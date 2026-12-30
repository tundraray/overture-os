import {
  HistoryEventSchema,
  type ModelChoice,
  RETRY_CONTINUED_REASON,
  ToolOutcomeSchema,
} from '@overture-os/contracts';
import type { SessionPatch } from '@overture-os/db';
import type {
  StepContext,
  StepResult,
  StepMessage,
} from '@overture-os/runtime';

import type { CallState } from '../../session/call-state';
import { stopEvent, type ResumeMark } from '../../session/resume';
import { interruptedResults } from '../../session/call-records';
import type { NewHistoryEntry } from '../../session/history';
import type { ActionCall } from '../../session/history-entries';
import type { Session } from '../../session/sessions';
import type { BaseAgent } from '../base-agent';
import {
  interruptedEvent,
  stepLogFields,
  type StepPrelude,
} from './step-common';
import {
  entriesOf,
  interruptedPresses,
  resumeMarkOf,
  startsTurn,
} from './deliver';

/** The session fields a continuation sets (Flow 6): the turn counter from zero, `closed` cleared. */
const CONTINUATION_PATCH: SessionPatch = { turns: 0, closed: false };

const continuedEvent = (
  reason: typeof RETRY_CONTINUED_REASON | null,
): NewHistoryEntry => ({
  kind: 'event',
  content: {
    event: HistoryEventSchema.enum.continued,
    reason,
    model: null,
  },
});

/** What the step found in its messages and its session before choosing the kind of work. */
export interface StepPlan {
  readonly continuation: Continuation | undefined;
  /** The step took an `interrupt` message (KD-3). */
  readonly interrupted: boolean;
  /** The step took a `compact` message: it compacts the history at once (context-compaction KD-9). */
  readonly compact: boolean;
  /** A message of another kind than `interrupt` is delivered: the `interrupted` mark goes (KD-3). */
  readonly otherMessages: boolean;
  /** The step took the user's `retry`: the failed turn waits for its answer. */
  readonly retried: boolean;
  /** Open calls of the agent before the step. */
  readonly open: readonly CallState[];
  /** The saved choice this step starts its turn on (`turnChoiceOf`); `null` — the turn's model goes on. */
  readonly choice: ModelChoice | null;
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
 * A stop, an interrupt or a `compact` closes the open calls in the prelude: they are never run, so a manual
 * compaction summarizes whole steps (context-compaction KD-8, KD-9).
 */
export function closesOpen(plan: StepPlan): boolean {
  return (
    plan.interrupted ||
    plan.compact ||
    (plan.continuation?.stop ?? null) !== null
  );
}

/**
 * The events of the prelude, which follow the results of the calls it closes (Flow 6, Flow 7, KD-3):
 * for a stopped agent its stop event — the one `history` showed derived until now — then `continued`, which names a
 * retry; the task a runtime failure ended has an open session, and its retry is written all the same; on an `interrupt` the `interrupted` event.
 */
function preludeEvents(plan: StepPlan): NewHistoryEntry[] {
  const stop = plan.continuation?.stop ?? null;
  const entries: NewHistoryEntry[] = [];
  if (stop !== null) entries.push(stopEvent(stop.withParent));
  if (plan.retried) entries.push(continuedEvent(RETRY_CONTINUED_REASON));
  else if (plan.continuation !== undefined) entries.push(continuedEvent(null));
  if (plan.interrupted) entries.push(interruptedEvent(null));
  return entries;
}

const pressEntry = (call: ActionCall): NewHistoryEntry => ({
  kind: 'action_call',
  content: { source: 'button', call },
});

/** Writes the presses among `messages` an `interrupt` came after: each a call that ended before it ran. */
export async function writeInterruptedPresses(
  agent: Pick<BaseAgent, 'callRecords' | 'history' | 'caller'>,
  messages: readonly StepMessage[],
): Promise<void> {
  for (const call of interruptedPresses(messages)) {
    await agent.history.append(agent.caller.agentId, [pressEntry(call)]);
    await agent.callRecords.close(
      agent.caller,
      { ...call, origin: { kind: 'button' } },
      { outcome: ToolOutcomeSchema.enum.interrupted },
    );
  }
}

/**
 * What the agent writes ahead of the chosen step (Flow 6, Flow 7, KD-3): the continuation entries of a
 * finished agent, then on an `interrupt` the open calls and the presses it came after closed and the `interrupted`
 * event; the `interrupted` mark cleared by a message of another kind; the turn's choice adopted. The model sees the
 * open calls as the commit will close them. `undefined` when there is nothing to write.
 */
export function preludeOf(
  agent: Pick<BaseAgent, 'callRecords' | 'history' | 'caller'>,
  ctx: StepContext,
  session: Session,
  plan: StepPlan,
): StepPrelude | undefined {
  const closes = closesOpen(plan);
  const events = preludeEvents(plan);
  const presses = interruptedPresses(ctx.messages);
  const entries = [
    ...(closes ? interruptedResults(plan.open, new Date()) : []),
    ...presses.flatMap((call) => [
      pressEntry(call),
      ...interruptedResults(
        [{ ...call, sentAt: null, delegation: null }],
        new Date(),
      ),
    ]),
    ...events,
  ];

  const clearsMark = session.interrupted && plan.otherMessages;
  const patch: SessionPatch = {
    ...(plan.continuation === undefined ? {} : CONTINUATION_PATCH),
    ...(clearsMark ? { interrupted: false } : {}),
    ...(plan.choice === null ? {} : { adoptedChoice: plan.choice }),
  };
  if (entries.length === 0 && Object.keys(patch).length === 0) return undefined;

  return {
    entries,
    patch,
    write: async () => {
      // The results are appended here, ahead of the events the caller appends.
      if (closes) await agent.callRecords.closeOpen(agent.caller);
      await writeInterruptedPresses(agent, ctx.messages);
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
 * An `interrupt` and no other message (KD-3): the open calls and the presses it interrupted closed, the `interrupted`
 * event, the session marked "interrupted" with its turn counter reset; the agent waits for
 * a message.
 */
export function interruptWait(
  agent: Pick<BaseAgent, 'history' | 'sessions' | 'messageRows' | 'tasks'>,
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
      await agent.history.append(ctx.taskId, [
        ...(await prelude.write()),
        ...(await entriesOf(agent, ctx)),
      ]);
      await agent.sessions.interrupted(ctx.taskId, prelude.patch);
    },
  };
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
