import {
  AgentMessageKindSchema,
  type AgentVersion,
  HistoryEventSchema,
  type ModelChoice,
} from '@overture-os/contracts';
import type { SessionPatch } from '@overture-os/db';
import type {
  StepContext,
  StepResult,
  StepMessage,
} from '@overture-os/runtime';

import { type CallState, isDelegated } from '../../session/call-state';
import { stopEvent, type ResumeMark } from '../../session/resume';
import type { NewHistoryEntry } from '../../session/history';
import type { Session } from '../../session/sessions';
import type { BaseAgent } from '../base-agent';
import { isDecided, type ParkedCall } from './parked-calls';
import { stepLogFields, type StepPrelude } from './step-common';
import { resumeMarkOf, startsTurn } from './deliver';

const { user_message: userMessage } = AgentMessageKindSchema.enum;

/** The session fields a continuation sets (Flow 6): the turn counter from zero, `closed` cleared. */
const CONTINUATION_PATCH: SessionPatch = { turns: 0, closed: false };

const CONTINUED_EVENT: NewHistoryEntry = {
  kind: 'event',
  content: {
    event: HistoryEventSchema.enum.continued,
    reason: null,
    model: null,
  },
};

const INTERRUPTED_EVENT: NewHistoryEntry = {
  kind: 'event',
  content: {
    event: HistoryEventSchema.enum.interrupted,
    reason: null,
    model: null,
  },
};

/** What the step found in its messages and its session before choosing the kind of work. */
export interface StepPlan {
  readonly continuation: Continuation | undefined;
  /** The step took an `interrupt` message (KD-3). */
  readonly interrupted: boolean;
  /** The step took a `compact` message: it compacts the history at once (context-compaction KD-9). */
  readonly compact: boolean;
  /** A message of another kind than `interrupt` is delivered: the `interrupted` mark goes (KD-3). */
  readonly otherMessages: boolean;
  /** Open calls of the agent before the step, without the parked ones. */
  readonly open: readonly CallState[];
  /** The calls whose cards do not hold the agent; empty for an agent whose cards do (`BaseAgent.cardHolds`). */
  readonly parked: readonly ParkedCall[];
  /** The saved choice this step starts its turn on (`turnChoiceOf`); `null` — the turn's model goes on. */
  readonly choice: ModelChoice | null;
  /** The version this step starts its turn on (`turnVersionOf`); `null` — the conversation's version goes on. */
  readonly version: AgentVersion | null;
}

/**
 * The choice a step adopts (turn-context KD-2, Invariant 2): a root's step that delivers the user's message or
 * retry starts a turn, and it runs on the saved choice; every other step of the turn runs on the conversation's model
 * and level.
 */
export function turnChoiceOf(
  session: Pick<Session, 'nextChoice'>,
  messages: readonly StepMessage[],
): ModelChoice | null {
  return startsTurn(messages) ? session.nextChoice : null;
}

/**
 * The version a step goes over to when it delivers a message of the user: the active one of the record the agent
 * follows; `null` — the agent follows none, or is on it already.
 */
export async function turnVersionOf(
  { followedRecord, library }: Pick<BaseAgent, 'followedRecord' | 'library'>,
  session: Pick<Session, 'versionId'>,
  messages: readonly StepMessage[],
): Promise<AgentVersion | null> {
  if (
    followedRecord === null ||
    !messages.some(({ kind }) => kind === userMessage)
  )
    return null;
  const { versionId } = await library.resolveBuiltin(followedRecord);
  return versionId === session.versionId ? null : library.version(versionId);
}

type PlanEnds = Pick<StepPlan, 'interrupted' | 'compact' | 'continuation'>;

/** A stop or an interrupt: whatever the agent was doing is cut off, a call the user has approved included. */
function cutsOff(
  plan: Pick<StepPlan, 'interrupted' | 'continuation'>,
): boolean {
  return plan.interrupted || (plan.continuation?.stop ?? null) !== null;
}

/**
 * A stop, an interrupt or a `compact` closes the open calls in the prelude: they are never run, so a manual
 * compaction summarizes whole steps. The step runs no parked call either.
 */
export function closesOpen(plan: PlanEnds): boolean {
  return cutsOff(plan) || plan.compact;
}

/**
 * The calls the prelude closes: the parked ones whose card was dropped, always, and the decided ones on a stop or an
 * interrupt; the open ones when the step runs none of them, but a sent `task` call, which the tool step closes. A
 * parked call whose card is open stays, and a decided one waits for the step after a compaction.
 */
export function closingCalls(
  plan: PlanEnds & Pick<StepPlan, 'open' | 'parked'>,
): CallState[] {
  return [
    ...plan.parked.flatMap((parked) =>
      parked.card === 'dropped' || (cutsOff(plan) && isDecided(parked))
        ? [parked.call]
        : [],
    ),
    ...(closesOpen(plan) ? plan.open.filter((call) => !isDelegated(call)) : []),
  ];
}

/**
 * The events of the prelude, which follow the results of the calls it closes (Flow 6, Flow 7, KD-3):
 * for a stopped agent its stop event — the one `history` showed derived until now — then `continued`;
 * on an `interrupt` the `interrupted` event.
 */
function preludeEvents(plan: StepPlan): NewHistoryEntry[] {
  const stop = plan.continuation?.stop ?? null;
  const entries: NewHistoryEntry[] = [];
  if (stop !== null) entries.push(stopEvent(stop.withParent));
  if (plan.continuation !== undefined) entries.push(CONTINUED_EVENT);
  if (plan.interrupted) entries.push(INTERRUPTED_EVENT);
  return entries;
}

/**
 * What the agent writes ahead of the chosen step (Flow 6, Flow 7, KD-3): the continuation entries of a
 * finished agent, then the calls it closes (`closingCalls`) and on an `interrupt` the `interrupted` event; the
 * `interrupted` mark cleared by a message of another kind; the turn's choice adopted (turn-context KD-2) and its version. The model sees the open calls as the commit
 * will close them. `undefined` when there is nothing to write.
 */
export async function preludeOf(
  agent: Pick<BaseAgent, 'callRecords'>,
  ctx: StepContext,
  session: Session,
  plan: StepPlan,
): Promise<StepPrelude | undefined> {
  const closing = closingCalls(plan);
  const events = preludeEvents(plan);
  const entries = [
    ...(await agent.callRecords.interruptedPreview(ctx.taskId, closing)),
    ...events,
  ];

  const clearsMark = session.interrupted && plan.otherMessages;
  const patch: SessionPatch = {
    ...(plan.continuation === undefined ? {} : CONTINUATION_PATCH),
    ...(clearsMark ? { interrupted: false } : {}),
    ...(plan.choice === null ? {} : { adoptedChoice: plan.choice }),
    // The start holds the prompt and the tools of the version, so both go in one patch.
    ...(plan.version === null
      ? {}
      : { agentVersionId: plan.version.id, requestStart: null }),
  };
  if (entries.length === 0 && Object.keys(patch).length === 0) return undefined;

  return {
    entries,
    patch,
    write: async () => {
      // The results are appended here, ahead of the events the caller appends.
      await agent.callRecords.closeInterrupted(ctx.taskId, closing);
      return events;
    },
  };
}

/**
 * The tool step does not know the prelude: its commit is wrapped so the prelude goes first, in the same
 * transaction. A step abandoned without a commit stays so.
 */
export function withPrelude(
  agent: Pick<BaseAgent, 'history' | 'conversationRows'>,
  ctx: StepContext,
  result: StepResult,
  prelude: StepPrelude | undefined,
): StepResult {
  const inner = result.commit;
  if (prelude === undefined || inner === undefined) return result;
  return {
    ...result,
    commit: async (effects) => {
      await agent.history.append(ctx.taskId, await prelude.write());
      await agent.conversationRows.update(ctx.taskId, prelude.patch);
      await inner(effects);
    },
  };
}

/**
 * An `interrupt` and no other message (KD-3): the open calls closed, the `interrupted`
 * event, the session marked "interrupted" with its turn counter reset; the agent waits for a message.
 */
export function interruptWait(
  agent: Pick<BaseAgent, 'history' | 'sessions'>,
  ctx: StepContext,
  prelude: StepPrelude,
  startedAt: number,
): StepResult {
  ctx.logger.info(
    'agent step finished',
    stepLogFields(ctx, 'interrupt', startedAt, 'wait'),
  );
  return {
    outcome: 'wait',
    commit: async () => {
      // The step's only messages are `interrupt`s: they add no entry of their own.
      await agent.history.append(ctx.taskId, await prelude.write());
      await agent.sessions.interrupted(ctx.taskId, prelude.patch);
    },
  };
}

/**
 * A step with nothing to answer: every call left waits for the user, and nothing came since the model's last answer. The
 * agent waits for a message; the model is not called.
 */
export function parkedWait(
  agent: Pick<BaseAgent, 'history' | 'conversationRows'>,
  ctx: StepContext,
  prelude: StepPrelude | undefined,
  startedAt: number,
): StepResult {
  ctx.logger.info(
    'agent step finished',
    stepLogFields(ctx, 'parked', startedAt, 'wait'),
  );
  return withPrelude(
    agent,
    ctx,
    { outcome: 'wait', commit: async () => {} },
    prelude,
  );
}

/** A finished agent continues with this step (Flow 6); `stop` is set when the runtime had stopped it (Flow 7). */
export interface Continuation {
  readonly stop: { readonly withParent: boolean } | null;
}

export interface ContinuationInput {
  readonly session: Session;
  readonly messages: readonly StepMessage[];
}

/**
 * Whether this step continues a finished agent: its session is `closed` (it completed or failed by
 * itself) or a message carries the `resume.stopped` mark (plan Notes 5). Pure, so the step knows
 * before its commit that the open calls of a stopped agent are closed, not run.
 */
export function continuationOf(
  input: ContinuationInput,
): Continuation | undefined {
  const mark = input.messages
    .map(resumeMarkOf)
    .find((resume): resume is ResumeMark => resume !== undefined);
  if (mark !== undefined) return { stop: { withParent: mark.withParent } };
  if (input.session.closed) return { stop: null };
  return undefined;
}
