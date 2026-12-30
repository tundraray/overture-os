import { randomUUID } from 'node:crypto';
import {
  AgentMessageKindSchema,
  CliExecutorSchema,
  type CliTurn,
  type CliTurnResult,
} from '@overture-os/contracts';
import type { CliTurnMark, ConversationCli } from '@overture-os/db';
import type { StepContext, StepResult } from '@overture-os/runtime';

import { agentOwner } from '../agent/agent-state';
import type { TurnWork } from '../agent/base-agent';
import { entriesOf } from '../agent/step/deliver';
import { closesOpen } from '../agent/step/prelude';
import {
  failedEvent,
  FAILURE_REASONS,
  stepLogFields,
} from '../agent/step/step-common';
import { STEP_RESERVE_MS } from '../apps/local-action-runs';
import { attachedFiles, type HistoryEntry } from '../session/history-entries';
import { cutText, readToolResultSettings } from '../tools/results/large-result';
import { AttachedTurn, type RunningCli } from './attached-turn';
import type { CliAgent } from './cli-agent';
import { openCliCalls } from './cli-entries';
import type { CliAttachmentEnd } from './cli-turns';

/** The step kind in the step log. */
const STEP_KIND = 'cli_turn';

/** The first entry of a conversation: its first message. */
const FIRST_SEQ = 1;

const MESSAGE_KINDS: ReadonlySet<string> = new Set([
  AgentMessageKindSchema.enum.user_message,
  AgentMessageKindSchema.enum.agent_message,
]);

type MessageEntry = Extract<
  HistoryEntry,
  { kind: 'task' | 'user_message' | 'agent_message' }
>;

const isMessage = (entry: HistoryEntry): entry is MessageEntry =>
  entry.kind === 'task' ||
  entry.kind === 'user_message' ||
  entry.kind === 'agent_message';

/** The id of a message for the computer: its place in the history, so it never changes. */
const messageIdOf = ({ seq }: Pick<HistoryEntry, 'seq'>): string => String(seq);

function toTurnMessage(entry: MessageEntry): CliTurn['messages'][number] {
  return {
    id: messageIdOf(entry),
    text: entry.content.text,
    files: entry.kind === 'agent_message' ? [] : attachedFiles(entry.content),
  };
}

/** The turn a step works on: `starts` — this step sends the one command that starts it. */
interface TurnToRun {
  readonly mark: CliTurnMark;
  readonly starts: boolean;
}

/** How the step left a turn: `left` — it goes on without the step; otherwise the turn is closed. */
type TurnEnd =
  | { readonly kind: 'left' }
  /** `undelivered` — the messages that came too late for the turn, by id. */
  | { readonly kind: 'closed'; readonly undelivered: readonly string[] };

const LEFT: TurnEnd = { kind: 'left' };

/**
 * The step of a conversation with a CLI. It writes the delivered messages, takes the turn that runs or marks a new
 * one, and stays attached to it: the id of a turn is in the database before the computer is told to start it, one
 * command starts it, and every later step only attaches by that id. The step leaves a turn that goes on when its time
 * ends or it is aborted, and the next step attaches; it gives its slot back while it waits.
 */
export async function runCliStep(
  agent: CliAgent,
  ctx: StepContext,
  work: TurnWork,
): Promise<StepResult> {
  const { state, plan, prelude, startedAt } = work;
  const marked = closesOpen(plan) ? null : cliOf(state.session).turn;
  const waits =
    ctx.messages.some(({ kind }) => MESSAGE_KINDS.has(kind)) ||
    (state.entries.length === 1 && state.lastSeq === FIRST_SEQ);
  const starts = marked === null && waits;

  const prepared = await ctx.guardWithDelivery(async () => {
    if (prelude !== undefined)
      await agent.history.append(ctx.taskId, await prelude.write());
    const delivered = await agent.history.append(
      ctx.taskId,
      await entriesOf(agent, ctx),
    );
    const mark = starts
      ? newMark(delivered.find(isMessage)?.seq ?? FIRST_SEQ)
      : marked;
    await agent.conversationRows.update(ctx.taskId, {
      ...prelude?.patch,
      cli: { turn: mark },
    });
    return mark;
  });
  const goesOn = (): StepResult => {
    ctx.logger.info(
      'agent step finished',
      stepLogFields(ctx, STEP_KIND, startedAt, 'continue'),
    );
    return { outcome: 'continue' };
  };
  if (prepared.outcome === 'fenced') return goesOn();

  let turn: TurnToRun | null =
    prepared.value === null ? null : { mark: prepared.value, starts };
  while (turn !== null) {
    if (turn.starts && (await ownerDisabled(agent, ctx))) {
      if (!(await refuseDisabled(agent, ctx))) return goesOn();
      break;
    }
    const end = await followTurn(agent, ctx, turn);
    if (end.kind === 'left') return goesOn();
    if (end.undelivered.length === 0) break;
    const mark = newMark(Math.min(...end.undelivered.map(Number)));
    const next = await ctx.guard(() =>
      agent.conversationRows.update(ctx.taskId, { cli: { turn: mark } }),
    );
    if (next.outcome === 'fenced') return goesOn();
    turn = { mark, starts: true };
  }
  return restAfterTurn(agent, ctx, startedAt);
}

const newMark = (fromSeq: number): CliTurnMark => ({
  id: randomUUID(),
  accepted: 0,
  fromSeq,
});

function cliOf({
  taskId,
  cli,
}: {
  readonly taskId: string;
  readonly cli: ConversationCli | null;
}): ConversationCli {
  if (cli === null) throw new Error(`Conversation ${taskId} has no CLI`);
  return cli;
}

async function ownerDisabled(
  agent: CliAgent,
  ctx: StepContext,
): Promise<boolean> {
  const access = await agent.accessGate.tools(agentOwner(ctx));
  return access.kind === 'owner_disabled';
}

/** A disabled user's turn does not start; `false` — the step is no longer current. */
async function refuseDisabled(
  agent: CliAgent,
  ctx: StepContext,
): Promise<boolean> {
  const { outcome } = await ctx.guard(async () => {
    await agent.history.append(ctx.taskId, [
      failedEvent(FAILURE_REASONS.owner_disabled, null),
    ]);
    await agent.conversationRows.update(ctx.taskId, { cli: { turn: null } });
  });
  return outcome === 'committed';
}

/** Starts the turn or attaches to it, and stays with it until it is closed or the step's time ends. */
async function followTurn(
  agent: CliAgent,
  ctx: StepContext,
  { mark, starts }: TurnToRun,
): Promise<TurnEnd> {
  const session = await agent.sessions.get(ctx.taskId);
  if (session === undefined)
    throw new Error(`Agent ${ctx.taskId} has no session`);
  const cli: RunningCli = { ...cliOf(session), turn: mark };
  const entries = await agent.history.visible(ctx.taskId);
  const messages = entries.filter(
    (entry): entry is MessageEntry =>
      isMessage(entry) && entry.seq >= mark.fromSeq,
  );
  const attached = new AttachedTurn(agent, ctx, cli, openCliCalls(entries));
  const address = {
    ownerId: agentOwner(ctx),
    installationId: cli.installationId,
  };
  const undelivered = new Set<string>();
  const until = ctx.deadline - STEP_RESERVE_MS;
  let starting = starts;
  for (;;) {
    const waitMs = until - Date.now();
    if (waitMs <= 0 || ctx.signal.aborted) return LEFT;
    const ending = agent.turns.attach({
      address,
      turn: {
        turnId: mark.id,
        conversationId: ctx.taskId,
        placeId: cli.placeId,
        executor: CliExecutorSchema.parse(session.model),
        after: attached.lastAccepted,
        ...(starting
          ? {
              start: {
                model: cli.model,
                effort: cli.effort,
                compact: false,
                actions: [],
              },
            }
          : {}),
        messages: messages
          .map(toTurnMessage)
          .filter(({ id }) => !undelivered.has(id)),
        stop: false,
      },
      waitMs,
      signal: AbortSignal.any([ctx.signal, attached.broken.signal]),
      accept: (batch) => attached.accept(batch),
      reject: () => attached.reject(),
    });
    ctx.yieldSlot();
    const end = await ending;
    await attached.settled();
    if (end.status === 'turn_ended')
      for (const id of end.messageIds) undelivered.add(id);
    if (attached.closed)
      return { kind: 'closed', undelivered: [...undelivered] };
    const failure = failureOf(end, starting);
    if (failure !== null)
      return (await attached.fail(failure))
        ? { kind: 'closed', undelivered: [] }
        : LEFT;
    // The computer forgot the turn, or says it gave up its end, which the server never got.
    if (end.status === 'turn_unknown' || end.status === 'ended')
      return (await attached.lose())
        ? { kind: 'closed', undelivered: [...undelivered] }
        : LEFT;
    starting = false;
    if (end.status !== 'turn_ended')
      await agent.turns.untilConnected(
        address,
        AbortSignal.any([
          ctx.signal,
          AbortSignal.timeout(Math.max(0, until - Date.now())),
        ]),
      );
  }
}

/** Why the turn cannot go on: the computer refused it, or was away when the turn was to start. */
function failureOf(
  end: CliAttachmentEnd,
  starting: boolean,
): Extract<CliTurnResult, { status: 'refused' }> | null {
  if (end.status === 'refused') return end;
  return end.status === 'offline' && starting
    ? { status: 'refused', reason: 'desktop_offline' }
    : null;
}

/**
 * What follows a closed turn, read from the history, so a step repeated after a restart ends the same way: a root
 * waits for the next message, a child completes with the CLI's last own text or fails with the reason the turn ended
 * by. A child the user interrupted waits as a root does.
 */
async function restAfterTurn(
  agent: CliAgent,
  ctx: StepContext,
  startedAt: number,
): Promise<StepResult> {
  const result =
    ctx.parentId === null
      ? ({ outcome: 'wait' } as const)
      : await childResult(agent, ctx);
  ctx.logger.info(
    'agent step finished',
    stepLogFields(
      ctx,
      STEP_KIND,
      startedAt,
      result.outcome,
      result.outcome === 'fail' ? { reason: result.reason } : {},
    ),
  );
  return result;
}

async function childResult(
  agent: CliAgent,
  ctx: StepContext,
): Promise<StepResult> {
  const entries = await agent.history.visible(ctx.taskId);
  const { storeFromChars } = await readToolResultSettings(agent.settingsRows);
  const lastMessage = entries.findLastIndex(isMessage);
  const end = entries
    .slice(lastMessage + 1)
    .findLast(
      (entry) =>
        entry.kind === 'event' &&
        (entry.content.event === 'failed' ||
          entry.content.event === 'interrupted'),
    );
  if (end?.kind === 'event') {
    const { reason, detail } = end.content;
    if (reason === null) return { outcome: 'wait' };
    return {
      outcome: 'fail',
      reason,
      message: cutText(
        detail ?? `The turn of ${agent.run.name} ended: ${reason}`,
        storeFromChars,
      ),
      commit: () => agent.sessions.failed(ctx.taskId, {}),
    };
  }
  const report =
    entries.findLast(
      (entry) =>
        entry.kind === 'model_answer' &&
        entry.content.parentCallId === undefined &&
        entry.content.text !== '',
    ) ?? null;
  return {
    outcome: 'complete',
    result: {
      report:
        report?.kind === 'model_answer'
          ? cutText(report.content.text, storeFromChars)
          : '',
      document: null,
    },
    commit: () =>
      agent.conversationRows.update(ctx.taskId, { turns: 0, closed: true }),
  };
}
