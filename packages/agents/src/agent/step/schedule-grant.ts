import {
  type HistoryEntryKind,
  HistoryEventSchema,
} from '@overture-os/contracts';
import type { StepContext } from '@overture-os/runtime';

import type { NewHistoryEntry } from '../../session/history';
import type { HistoryEntry } from '../../session/history-entries';
import { agentTaskInputOf } from '../../session/sessions';
import { isScript, ScriptTaskInputSchema } from '../../session/task-tree';
import { agentOwner } from '../agent-state';
import type { BaseAgent } from '../base-agent';
import { lastTurnEnd, owesAnswer } from '../rules/turn-rules';

type GrantAgent = Pick<BaseAgent, 'history' | 'tasks' | 'input'>;
type GrantStep = Pick<StepContext, 'taskId' | 'rootId' | 'ownerId'>;

/** Entries read at once while the start of the turn is looked for. */
const PAGE_ENTRIES = 50;

/** What a turn begins with: a message, a report, a notice, or the end of a call whose card the user answered. */
const OPENING_KINDS: ReadonlySet<HistoryEntryKind> = new Set([
  'task',
  'user_message',
  'agent_message',
  'child_report',
  'notice',
  'tool_result',
]);

/** `seq` of the event that ends a history copied from a fork's source or an export file; 0 without one. */
const inheritedEnd = (entries: readonly HistoryEntry[]): number =>
  entries.findLast(
    (entry) =>
      entry.kind === 'event' &&
      entry.content.event === HistoryEventSchema.enum.forked,
  )?.seq ?? 0;

/** The agent's own entries since its last turn ended, without those of an inherited history, straight from the table: a compaction hides none of them. */
export async function writtenTurn(
  history: Pick<BaseAgent['history'], 'cardsPageBefore'>,
  taskId: string,
): Promise<readonly HistoryEntry[]> {
  let entries: HistoryEntry[] = [];
  for (;;) {
    const page = await history.cardsPageBefore(
      taskId,
      entries[0]?.seq,
      PAGE_ENTRIES,
    );
    entries = [...page, ...entries];
    const previousEnd = Math.max(lastTurnEnd(entries), inheritedEnd(entries));
    if (previousEnd > 0 || page.length < PAGE_ENTRIES)
      return entries.filter(({ seq }) => seq > previousEnd);
  }
}

/**
 * Whether the agent only waits after these entries: nothing is left to answer, and every call has its result or a card
 * that parks it.
 */
function isAtRest(entries: readonly NewHistoryEntry[]): boolean {
  const settled = new Set(
    entries.flatMap((entry) =>
      entry.kind === 'tool_result' ||
      (entry.kind === 'tool_confirmation' && entry.content.parked === true)
        ? [entry.content.callId]
        : [],
    ),
  );
  return (
    !owesAnswer(entries) &&
    entries.every(
      (entry) =>
        entry.kind !== 'model_answer' ||
        entry.content.toolCalls.every(({ callId }) => settled.has(callId)),
    )
  );
}

/** The turn from the last message that came while the agent only waited: it opens a turn of its own. */
function fromMessageAtRest(
  turn: readonly NewHistoryEntry[],
): readonly NewHistoryEntry[] {
  const start = turn.findLastIndex(
    (entry, index) =>
      entry.kind === 'user_message' && isAtRest(turn.slice(0, index)),
  );
  return start === -1 ? turn : turn.slice(start);
}

/** The schedule whose turn started the subagent or the background script. */
async function scheduleOfStarted(
  agent: GrantAgent,
  ctx: GrantStep,
  taskId: string,
): Promise<string | undefined> {
  const task = await agent.tasks.get(taskId, agentOwner(ctx));
  const { scheduleId } = isScript(task)
    ? ScriptTaskInputSchema.parse(task.input)
    : agentTaskInputOf(task.input);
  return scheduleId;
}

/** The schedule that opened the turn: by its message, or by the subagent or the script whose end opened it. */
async function openingSchedule(
  agent: GrantAgent,
  ctx: GrantStep,
  opener: NewHistoryEntry | undefined,
): Promise<string | undefined> {
  switch (opener?.kind) {
    case 'task':
    case 'user_message':
      return opener.content.schedule?.scheduleId;
    case 'child_report':
      return scheduleOfStarted(agent, ctx, opener.content.agentId);
    case 'notice':
      return opener.content.scriptId === undefined
        ? undefined
        : scheduleOfStarted(agent, ctx, opener.content.scriptId);
    default:
      return undefined;
  }
}

/**
 * The schedules of the step's turn, the one that opened it first; empty — the user attends. Its permission holds to the
 * end of the turn, whoever writes in it, and in a subagent started there. `delivered` — the entries the step has not
 * written yet.
 */
export async function schedulesOfTurn(
  agent: GrantAgent,
  ctx: GrantStep,
  delivered: readonly NewHistoryEntry[],
): Promise<string[]> {
  if (ctx.taskId !== ctx.rootId)
    return agent.input.scheduleId === undefined ? [] : [agent.input.scheduleId];
  const turn = fromMessageAtRest([
    ...(await writtenTurn(agent.history, ctx.rootId)),
    ...delivered,
  ]);
  const opened = await openingSchedule(
    agent,
    ctx,
    turn.find(({ kind }) => OPENING_KINDS.has(kind)),
  );
  if (opened === undefined) return [];
  const others = turn.flatMap((entry) =>
    entry.kind === 'user_message' && entry.content.schedule !== null
      ? [entry.content.schedule.scheduleId]
      : [],
  );
  return [...new Set([opened, ...others])];
}
