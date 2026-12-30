import {
  AgentMessageKindSchema,
  CliExecutorSchema,
  type CliTurn,
  type CliTurnResult,
} from '@overture-os/contracts';
import type { CliTurnMark, ConversationCli } from '@overture-os/db';
import {
  isFinished,
  type StepContext,
  type StepMessage,
  type StepResult,
} from '@overture-os/runtime';

import { agentOwner } from '../agent/agent-state';
import type { TurnWork } from '../agent/base-agent';
import { entriesOf } from '../agent/step/deliver';
import {
  failedEvent,
  FAILURE_REASONS,
  stepLogFields,
} from '../agent/step/step-common';
import { STEP_RESERVE_MS } from '../apps/local-action-runs';
import { foldCalls } from '../session/call-state';
import { attachedFiles, type HistoryEntry } from '../session/history-entries';
import { cutText, readToolResultSettings } from '../tools/results/large-result';
import { ActionCalls } from './action-calls';
import { AttachedTurn, type RunningCli, type TurnRole } from './attached-turn';
import type { CliAgent } from './cli-agent';
import { openCliCalls } from './cli-entries';
import type { CliAttachmentEnd } from './cli-turns';
import { openCards, RequestCards } from './request-cards';
import { keepStopped } from './stopped-messages';
import { markTurn, newMark } from './turn-mark';

/** The step kind in the step log. */
const STEP_KIND = 'cli_turn';

/**
 * How long the computer may take to stop a turn; then the server closes it alone. Outlasts what the desktop app gives a
 * program: up to 5 seconds to take the interrupt and 45 more to end its processes.
 */
const STOP_MS = 60_000;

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

/** Whether the message goes into the CLI's turn. */
const isQueuedMessage = ({ kind }: StepMessage): boolean =>
  MESSAGE_KINDS.has(kind);

/** The turn's mark points past every message: the turn compacts the context and carries none. */
const isCompaction = (
  entries: readonly HistoryEntry[],
  { fromSeq }: CliTurnMark,
): boolean =>
  !entries.some((entry) => isMessage(entry) && entry.seq >= fromSeq);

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
  /** `next` — the turn marked for the messages that came too late for this one. */
  | { readonly kind: 'closed'; readonly next: CliTurnMark | null };

const LEFT: TurnEnd = { kind: 'left' };

/**
 * The step of a conversation with a CLI. It writes the delivered messages, takes the turn that runs or marks a new
 * one, and stays attached to it: the id of a turn is in the database before the computer is told to start it, one
 * command starts it, and every later step only attaches by that id. The step leaves a turn that goes on when its time
 * ends, it is aborted or a message comes, and the next step attaches with the message; it gives its slot back while it
 * waits. While a card of the turn waits for the user, or the turn compacts the context, messages stay in the queue.
 */
export async function runCliStep(
  agent: CliAgent,
  ctx: StepContext,
  work: TurnWork,
): Promise<StepResult> {
  const { state, plan, prelude, startedAt } = work;
  if (plan.interrupted) return stopStep(agent, ctx, work);
  const { turn: marked, lastTurnAfterSeq } = cliOf(state.session);
  const holds =
    marked === null
      ? plan.compact
      : isCompaction(state.entries, marked) ||
        (await openCards(agent, ctx)).size > 0;
  const starts =
    marked === null &&
    (plan.compact ||
      ctx.messages.some(isQueuedMessage) ||
      (state.entries.length === 1 && state.lastSeq === FIRST_SEQ));
  if (holds) ctx.leaveInQueue(ctx.messages.filter(isQueuedMessage));

  const prepared = await ctx.guardWithDelivery(async () => {
    if (prelude !== undefined)
      await agent.history.append(ctx.taskId, await prelude.write());
    const delivered = await agent.history.append(
      ctx.taskId,
      await entriesOf(agent, {
        taskId: ctx.taskId,
        ownerId: ctx.ownerId,
        type: ctx.type,
        input: ctx.input,
        messages: ctx.messages,
      }),
    );
    if (starts && !plan.compact) {
      if (prelude !== undefined)
        await agent.conversationRows.update(ctx.taskId, prelude.patch);
      // Before the first turn the CLI has got nothing, the messages of an interrupted start included.
      const first =
        lastTurnAfterSeq === null ? undefined : delivered.find(isMessage);
      return markTurn(agent, ctx.taskId, first?.seq ?? FIRST_SEQ);
    }
    const mark = starts ? newMark(state.lastSeq + 1) : marked;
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
    turn = end.next && { mark: end.next, starts: true };
  }
  return restAfterTurn(agent, ctx, startedAt);
}

/**
 * The step that took an `interrupt`: the cards go, the CLI stops, and the turn is closed with the mark once its last
 * events are here — or without them when the computer is away or silent for `STOP_MS`. The `interrupt` counts as
 * delivered only in the transaction that closes the turn, so the step after a restart, or after a step with less than
 * `STOP_MS` left, stops it again. What had waited in the queue before the `interrupt` is kept aside; what came after it
 * starts the next turn.
 */
async function stopStep(
  agent: CliAgent,
  ctx: StepContext,
  { state, prelude, startedAt }: TurnWork,
): Promise<StepResult> {
  const stopped = ctx.messages.slice(
    0,
    ctx.messages.findLastIndex(
      ({ kind }) => kind === AgentMessageKindSchema.enum.interrupt,
    ) + 1,
  );
  ctx.leaveInQueue(ctx.messages.slice(stopped.length));
  const keep = (): Promise<void> =>
    keepStopped(
      agent,
      {
        taskId: ctx.taskId,
        rootId: ctx.rootId,
        ownerId: agentOwner(ctx),
        type: ctx.type,
        input: ctx.input,
      },
      stopped,
    );
  const { turn } = cliOf(state.session);
  if (turn !== null) {
    if (await stopTurn(agent, ctx, turn, keep))
      return restAfterTurn(agent, ctx, startedAt);
    ctx.leaveInQueue(ctx.messages);
    return { outcome: 'continue' };
  }
  await ctx.guardWithDelivery(async () => {
    const events = (await prelude?.write()) ?? [];
    await keep();
    await agent.history.append(ctx.taskId, events);
    await agent.sessions.interrupted(ctx.taskId, prelude?.patch ?? {});
  });
  return restAfterTurn(agent, ctx, startedAt);
}

/** Stops the turn on the computer and closes it; `false` — the step was cut off before that. */
async function stopTurn(
  agent: CliAgent,
  ctx: StepContext,
  mark: CliTurnMark,
  keep: () => Promise<void>,
): Promise<boolean> {
  const { attached, cards, address, command } = await takeTurn(
    agent,
    ctx,
    mark,
    keep,
  );
  if (cards.waiting) await ctx.guard(() => cards.withdraw());
  const waitMs = Math.max(
    0,
    Math.min(STOP_MS, ctx.deadline - STEP_RESERVE_MS - Date.now()),
  );
  const ending = agent.turns.attach({
    address,
    turn: {
      ...command,
      messages: [],
      stop: true,
    },
    waitMs,
    signal: AbortSignal.any([ctx.signal, attached.released.signal]),
    accept: (batch) => attached.accept(batch),
    reject: () => attached.reject(),
  });
  ctx.yieldSlot();
  const end = await ending;
  await attached.settled();
  if (attached.closed) return true;
  if (ctx.signal.aborted) return false;
  // The computer had less time than it may need: the next step asks it again.
  if (end.status === 'detached' && waitMs < STOP_MS) return false;
  const gone = end.status === 'turn_unknown' || end.status === 'ended';
  return attached.interrupt(gone ? null : 'computer_offline');
}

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

async function sessionOf(agent: CliAgent, { taskId }: StepContext) {
  const session = await agent.sessions.get(taskId);
  if (session === undefined) throw new Error(`Agent ${taskId} has no session`);
  return session;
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

/** The turn as a step works with it: what it takes, where it runs, its messages and the common part of its commands. */
async function takeTurn(
  agent: CliAgent,
  ctx: StepContext,
  mark: CliTurnMark,
  stops?: TurnRole['stops'],
) {
  const session = await sessionOf(agent, ctx);
  const cli: RunningCli = { ...cliOf(session), turn: mark };
  const entries = await agent.history.visible(ctx.taskId);
  const messages = entries.filter(
    (entry): entry is MessageEntry =>
      isMessage(entry) && entry.seq >= mark.fromSeq,
  );
  const cards = new RequestCards(
    agent,
    ctx,
    cli,
    session.description,
    await openCards(agent, ctx),
    // The first message is the assignment or a word of the agent above, not the user's own.
    ctx.parentId !== null && messages[0]?.kind !== 'user_message',
  );
  const actions = new ActionCalls(
    agent,
    ctx,
    cli,
    session.description,
    foldCalls(entries),
    () => void attached.heard(),
  );
  const attached = new AttachedTurn(
    agent,
    ctx,
    cli,
    openCliCalls(entries),
    cards,
    actions,
    { messageIds: messages.map(messageIdOf), stops },
  );
  return {
    cli,
    messages: messages.map(toTurnMessage),
    cards,
    actions,
    attached,
    address: {
      ownerId: agentOwner(ctx),
      installationId: cli.installationId,
    },
    command: {
      turnId: mark.id,
      conversationId: ctx.taskId,
      placeId: cli.placeId,
      executor: CliExecutorSchema.parse(session.model),
    },
  };
}

/** Starts the turn or attaches to it, and stays with it until it is closed, a message comes or the step's time ends. */
async function followTurn(
  agent: CliAgent,
  ctx: StepContext,
  { mark, starts }: TurnToRun,
): Promise<TurnEnd> {
  const turn = await takeTurn(agent, ctx, mark);
  const unsubscribe = agent.questions.hear(ctx.rootId, ({ taskId, status }) => {
    if (taskId === ctx.taskId || (status !== undefined && isFinished(status)))
      void turn.attached.heard();
  });
  try {
    return await attachUntilClosed(agent, ctx, turn, starts);
  } finally {
    unsubscribe();
    // An action started only with time for its end, which is written before the next step looks for it.
    await turn.actions.finished();
  }
}

async function attachUntilClosed(
  agent: CliAgent,
  ctx: StepContext,
  {
    attached,
    actions,
    address,
    command,
    cli,
    messages,
  }: Awaited<ReturnType<typeof takeTurn>>,
  starts: boolean,
): Promise<TurnEnd> {
  const until = ctx.deadline - STEP_RESERVE_MS;
  const compacts = messages.length === 0;
  const offered = starts && !compacts ? await actions.offered() : [];
  const projectId = starts ? await projectOf(agent, ctx) : null;
  let starting = starts;
  for (;;) {
    const waitMs = until - Date.now();
    if (waitMs <= 0 || ctx.signal.aborted) return LEFT;
    const ending = agent.turns.attach({
      address,
      turn: {
        ...command,
        ...(starting
          ? {
              start: {
                model: cli.model,
                effort: cli.effort,
                compact: compacts,
                projectId,
                actions: offered,
              },
            }
          : {}),
        messages,
        stop: false,
      },
      waitMs,
      signal: AbortSignal.any([ctx.signal, attached.released.signal]),
      accept: (batch) => attached.accept(batch),
      reject: () => attached.reject(),
    });
    ctx.yieldSlot();
    // Only now: the command is on its way, and a message that came before the step heard the tree is not missed.
    void attached.heard();
    const end = await ending;
    await attached.settled();
    if (attached.closed) return { kind: 'closed', next: attached.next };
    const failure = failureOf(end, starting);
    if (failure !== null)
      return (await attached.fail(failure))
        ? { kind: 'closed', next: null }
        : LEFT;
    // The computer forgot the turn, or says it gave up its end, which the server never got.
    if (end.status === 'turn_unknown' || end.status === 'ended')
      return (await attached.interrupt('turn_lost'))
        ? { kind: 'closed', next: null }
        : LEFT;
    if (attached.released.signal.aborted) return LEFT;
    starting = false;
    await agent.turns.untilConnected(
      address,
      AbortSignal.any([
        ctx.signal,
        attached.released.signal,
        AbortSignal.timeout(Math.max(0, until - Date.now())),
      ]),
    );
  }
}

/** The project whose folder the CLI works in; `null` — the conversation is in none. */
async function projectOf(
  agent: CliAgent,
  { rootId }: StepContext,
): Promise<string | null> {
  const root = await agent.conversationRows.find(rootId);
  if (root === undefined) throw new Error(`Conversation ${rootId} is missing`);
  return root.projectId;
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
 * waits for the next message, a child completes with the last own text of the CLI's last turn with messages or fails
 * with the reason that turn ended by. A child the user interrupted waits as a root does, also when its computer was away.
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
  const { lastTurnAfterSeq } = cliOf(await sessionOf(agent, ctx));
  const entries = (await agent.history.visible(ctx.taskId)).filter(
    ({ seq }) => seq > (lastTurnAfterSeq ?? 0),
  );
  const { storeFromChars } = await readToolResultSettings(agent.settingsRows);
  const end = entries.findLast(
    (entry) =>
      entry.kind === 'event' &&
      (entry.content.event === 'failed' ||
        entry.content.event === 'interrupted'),
  );
  if (end?.kind === 'event') {
    const { reason, detail } = end.content;
    if (reason === null || reason === 'computer_offline')
      return { outcome: 'wait' };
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
