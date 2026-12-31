import {
  HistoryEventSchema,
  type HistoryEntryKind,
} from '@overture-os/contracts';
import type { StepContext } from '@overture-os/runtime';

import type { NewHistoryEntry } from '../../session/history';
import type { HistoryEntry } from '../../session/history-entries';
import { TrackerWorkSchema, type TrackerWork } from '../../session/task-tree';
import { agentOwner } from '../agent-state';
import type { BaseAgent } from '../base-agent';
import { lastTurnEnd, owesAnswer } from '../rules/turn-rules';

type TurnAgent = Pick<BaseAgent, 'history' | 'tasks' | 'input'>;
type TurnStep = Pick<StepContext, 'taskId' | 'rootId' | 'ownerId'>;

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

/** The agents and the background scripts whose ends came in these entries, by task id. */
const reportersOf = (entries: readonly NewHistoryEntry[]): string[] =>
  entries.flatMap((entry) => {
    if (entry.kind === 'child_report') return [entry.content.agentId];
    if (entry.kind === 'notice') return entry.content.scriptId ?? [];
    return [];
  });

/** The task that sent the message at its time. */
const senderOf = (entry: NewHistoryEntry | undefined): string | undefined =>
  entry?.kind === 'task' || entry?.kind === 'user_message'
    ? entry.content.trackerTaskId
    : undefined;

/** What the ended agents and scripts carried of the tracker tasks, by task id; without any nothing is read. */
async function carriedBy(
  agent: TurnAgent,
  ctx: TurnStep,
  taskIds: readonly string[],
): Promise<ReadonlyMap<string, TrackerWork>> {
  if (taskIds.length === 0) return new Map();
  const tree = await agent.tasks.listTree(ctx.rootId, agentOwner(ctx));
  return new Map(
    tree
      .filter(({ taskId }) => taskIds.includes(taskId))
      .map(({ taskId, input }) => [taskId, TrackerWorkSchema.parse(input)]),
  );
}

/** The tasks whose run these entries bring to the turn: the senders of its messages and what its reporters carry. */
const grantingOf = (
  entries: readonly NewHistoryEntry[],
  carried: ReadonlyMap<string, TrackerWork>,
): string[] => {
  const taskIds = entries.flatMap((entry) => [
    senderOf(entry),
    ...reportersOf([entry]).flatMap(
      (reporter) => carried.get(reporter)?.grantingTaskIds,
    ),
  ]);
  return [...new Set(taskIds.filter((taskId) => taskId !== undefined))];
};

/** The tracker tasks of a turn. */
export interface TurnTasks {
  /**
   * The tasks whose run the turn is, the one that opened it first; empty — the user attends. They stay to the end of
   * the turn, whoever writes in it, and in a subagent started there.
   */
  readonly granting: readonly string[];
  /** Every task the turn works for: by its messages and by what ended in it. */
  readonly workingFor: readonly string[];
}

/** The tracker tasks of the step's turn. `delivered` — the entries the step has not written yet. */
export async function tasksOfTurn(
  agent: TurnAgent,
  ctx: TurnStep,
  delivered: readonly NewHistoryEntry[],
): Promise<TurnTasks> {
  if (ctx.taskId !== ctx.rootId) {
    const { grantingTaskIds = [], trackerTaskIds = [] } = agent.input;
    return { granting: grantingTaskIds, workingFor: trackerTaskIds };
  }
  const written = [
    ...(await writtenTurn(agent.history, ctx.rootId)),
    ...delivered,
  ];
  const carried = await carriedBy(agent, ctx, reportersOf(written));
  const workingFor = [
    ...new Set([
      ...written.flatMap((entry) => senderOf(entry) ?? []),
      ...[...carried.values()].flatMap(
        ({ trackerTaskIds = [] }) => trackerTaskIds,
      ),
    ]),
  ];

  const turn = fromMessageAtRest(written);
  const opener = turn.find(({ kind }) => OPENING_KINDS.has(kind));
  const openedByTask =
    opener !== undefined && grantingOf([opener], carried).length > 0;
  return {
    granting: openedByTask ? grantingOf(turn, carried) : [],
    workingFor,
  };
}
