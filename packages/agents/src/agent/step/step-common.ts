import {
  AgentFailureReasonSchema,
  chosenRecords,
  HistoryEventSchema,
  isStartableKind,
  type AttentionEvent,
  type ChipRecord,
  type CliFailure,
  type CliInterruption,
} from '@overture-os/contracts';
import type { SessionPatch } from '@overture-os/db';
import type {
  StepContext,
  StepEffects,
  StepResult,
} from '@overture-os/runtime';

import type { AccessAudit } from '../../access-gate';
import type { AgentTurnMessage } from '../../model/mastra-turn';
import {
  modelDeniedEntry,
  modelErrorMessage,
  modelRefusalMessage,
  refusalFields,
  type ModelError,
  type ModelNotStarted,
  type ModelRefusal,
} from '../../model/model-client';
import { buildProviderMessages } from '../../model/provider-messages';
import { signalConversation } from '../../session/conversation-signal';
import type { NewHistoryEntry } from '../../session/history';
import type { HistoryEntry, RequestTool } from '../../session/history-entries';
import type { Session } from '../../session/sessions';
import { agentOwner, type SessionHistory } from '../agent-state';
import type { BaseAgent } from '../base-agent';
import { withoutRefusedMessages } from '../rules/refused-turn';

import { mentionText, openMaterialText } from './message-materials';
import { sentLine } from './turn-context';

/** Failure reasons of the package (design-agents.md, AgentView `failureReason`). */
export const FAILURE_REASONS = AgentFailureReasonSchema.enum;

/**
 * What the agent writes before the step's own entries — a continuation (Flow 6, Flow 7) or
 * the closings of an interrupt (KD-3). The model sees `entries` in this step's call; `write` makes the
 * real writes in the commit transaction and returns the entries to append, ahead of the delivered
 * messages. `patch` — session fields the agent changes (the turn counter from zero, the
 * `interrupted` mark cleared); the step's own fields are applied over it.
 */
export interface StepPrelude {
  readonly entries: readonly NewHistoryEntry[];
  readonly write: () => Promise<readonly NewHistoryEntry[]>;
  readonly patch: SessionPatch;
}

/**
 * Entries not written yet, numbered after `lastSeq` as the commit will number them, so the model
 * sees them in this call.
 */
export function previewEntries(
  lastSeq: number,
  entries: readonly NewHistoryEntry[],
): HistoryEntry[] {
  const createdAt = new Date();
  // Each entry keeps its own kind and content; TypeScript cannot correlate them across the spread.
  return entries.map(
    (entry, index) =>
      ({
        seq: lastSeq + index + 1,
        kind: entry.kind,
        createdAt,
        content: entry.content,
      }) as HistoryEntry,
  );
}

/**
 * A record chosen for a message as the model reads it: its kind, id and name. An agent is started by its name, a
 * skill is read with `read_skill`.
 */
function chosenLine(record: ChipRecord): string {
  return record.kind === 'skill'
    ? `[The user chose the skill "${record.name}": read it with read_skill]`
    : `[The user chose a record: ${record.kind} ${record.id} "${record.name}"${
        isStartableKind(record.kind) ? ': start it by its name' : ''
      }]`;
}

/**
 * The entries as the model reads them, taken in order: a task or a message carries the time it was sent before its
 * text, in `startZone` until a platform message names another zone and in that one after it, a
 * line per chosen record after the text, a line per mention after that and what the user had open last.
 */
function asModelReads(
  entries: readonly HistoryEntry[],
  startZone: string,
): HistoryEntry[] {
  let timeZone = startZone;
  return entries.map((entry) => {
    if (entry.kind === 'platform_message')
      timeZone = entry.content.timeZone ?? timeZone;
    if (entry.kind === 'task' || entry.kind === 'user_message') {
      const { sentAt, tools, mentions, files } = entry.content;
      const open = openMaterialText(entry.content);
      const marked = [
        entry.content.text,
        ...chosenRecords(tools).map(chosenLine),
        ...mentions.map((mention) => mentionText(mention, files)),
        ...(open === null ? [] : [open]),
      ].join('\n\n');
      const text =
        sentAt === null ? marked : `${sentLine(sentAt, timeZone)}\n${marked}`;
      return entry.kind === 'task'
        ? { ...entry, content: { ...entry.content, text } }
        : { ...entry, content: { ...entry.content, text } };
    }
    return entry;
  });
}

/**
 * The provider messages of a step: the history read, then the entries not written yet (`shown`); `timeZone` — the
 * zone the send times are shown in from the start (turn-context KD-1); `startSeq` — the last own entry older than the
 * start the request goes with, `startTools` — the tools of that start; `toolResultPreviewChars` — a separate summary
 * request shows long tool results by their start; `throughSeq` — a separate summary request takes the own entries through
 * it and the previous summary; `reportPathOf` — the address put after a subagent's report (`BaseAgent.reportPath`). What the model declined to answer is left out before anything is cut.
 */
export function providerMessagesOf(
  view: SessionHistory,
  shown: readonly HistoryEntry[],
  options: {
    readonly timeZone: string;
    readonly startSeq: number;
    readonly startTools: readonly RequestTool[];
    readonly toolResultPreviewChars?: number;
    readonly throughSeq?: number;
    readonly reportPathOf: (agentId: string) => string | null;
  },
): AgentTurnMessage[] {
  const { forkPrefix } = view;
  const {
    timeZone,
    startSeq,
    startTools,
    toolResultPreviewChars,
    reportPathOf,
    throughSeq = Number.POSITIVE_INFINITY,
  } = options;
  const inherited = forkPrefix?.entries ?? [];
  const read = withoutRefusedMessages([
    ...inherited,
    ...view.entries,
    ...shown,
  ]);
  return buildProviderMessages({
    startSeq,
    startTools,
    reportPathOf,
    ...(toolResultPreviewChars === undefined ? {} : { toolResultPreviewChars }),
    ...(forkPrefix === undefined
      ? {}
      : {
          forkPrefix: {
            ...forkPrefix,
            entries: asModelReads(read.slice(0, inherited.length), timeZone),
          },
        }),
    entries: asModelReads(
      read
        .slice(inherited.length)
        .filter(
          (entry) => entry.seq <= throughSeq || entry.kind === 'compaction',
        ),
      timeZone,
    ),
  });
}

/**
 * The `failed` event that ends the turn in the history: it names the model of the failed call (turn-context KD-8), or
 * `null` when the runtime failed the task or the turn is of a CLI, whose program tells the text and the time of
 * `failure`.
 */
export function failedEvent(
  reason: string,
  model: string | null,
  { detail, resetAt }: Pick<CliFailure, 'detail' | 'resetAt'> = {},
): NewHistoryEntry {
  return {
    kind: 'event',
    content: {
      event: HistoryEventSchema.enum.failed,
      reason,
      model,
      ...(detail === undefined ? {} : { detail }),
      ...(resetAt === undefined ? {} : { resetAt }),
    },
  };
}

/** The `interrupted` event; `reason` — why a CLI's turn was cut off, `null` when the user interrupted it. */
export function interruptedEvent(
  reason: CliInterruption | null,
): NewHistoryEntry {
  return {
    kind: 'event',
    content: {
      event: HistoryEventSchema.enum.interrupted,
      reason,
      model: null,
    },
  };
}

/**
 * Sends an `attention` event about the step's conversation to its owner (live-feed design-server.md KD-4); called in
 * the step's commit, so a repeated step gives one event — from the commit that succeeded. The conversation is the
 * tree's root, whatever agent of the tree commits.
 */
export async function signalAttention(
  agent: Pick<BaseAgent, 'signals'>,
  ctx: StepContext,
  event: AttentionEvent,
): Promise<void> {
  const ownerId = agentOwner(ctx);
  await signalConversation(agent.signals, {
    ownerId,
    event: { type: 'attention', data: { threadId: ctx.rootId, event } },
  });
  ctx.logger.info('attention event sent in the step commit', {
    agentId: ctx.taskId,
    rootId: ctx.rootId,
    ownerId,
    stepNo: ctx.stepNo,
    event,
  });
}

/**
 * A failure of the agent itself (DC-1): the step's entries, then the `failed` event with the reason;
 * the session is closed and its turn counter reset. The model sees the delivered messages after a
 * continuation (KD-1). A root's failure also sends `attention` `failure` (live-feed KD-4).
 */
export function failResult(input: {
  readonly agent: Pick<BaseAgent, 'history' | 'sessions' | 'attention'>;
  readonly ctx: StepContext;
  readonly reason: string;
  /** The model of the failed call (the session's); the `failed` event names it. */
  readonly model: string;
  readonly message: string;
  /** Writes the entries before the event and returns them. */
  readonly writeEntries: (
    effects: StepEffects,
  ) => Promise<readonly NewHistoryEntry[]>;
  readonly patch: SessionPatch;
}): StepResult {
  const { agent, ctx, reason, message } = input;
  return {
    outcome: 'fail',
    reason,
    message,
    commit: async (effects) => {
      const entries = await input.writeEntries(effects);
      await agent.history.append(ctx.taskId, [
        ...entries,
        failedEvent(reason, input.model),
      ]);
      await agent.sessions.failed(ctx.taskId, input.patch);
      if (ctx.parentId === null) await agent.attention(ctx, 'failure');
    },
  };
}

/**
 * The first provider overflow of a model or compaction call (runtime-fixes design-steps.md, KD-5, Flow 2): the commit
 * writes what the step owes and sets the session's overflow mark, by which the next step compacts (context-compaction
 * KD-1); `last_input_tokens` stays the provider's count. No turn is counted, the step continues.
 */
function overflowResult(input: {
  readonly agent: Pick<BaseAgent, 'history' | 'conversationRows'>;
  readonly ctx: StepContext;
  readonly stepKind: string;
  readonly startedAt: number;
  readonly session: Pick<Session, 'model' | 'lastInputTokens'>;
  /** Writes the entries the step still owes and returns them. */
  readonly writeEntries: () => Promise<readonly NewHistoryEntry[]>;
  readonly patch: SessionPatch;
}): StepResult {
  const { agent, ctx, session } = input;
  ctx.logger.warn(
    'model context overflow: the next step compacts with tool result previews',
    {
      stepKind: input.stepKind,
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId: ctx.ownerId,
      stepNo: ctx.stepNo,
      model: session.model,
      lastInputTokens: session.lastInputTokens,
    },
  );
  ctx.logger.info(
    'agent step finished',
    stepLogFields(ctx, input.stepKind, input.startedAt, 'continue', {
      reason: FAILURE_REASONS.context_overflow,
      overflowMarked: true,
    }),
  );
  return {
    outcome: 'continue',
    commit: async () => {
      await agent.history.append(ctx.taskId, await input.writeEntries());
      await agent.conversationRows.update(ctx.taskId, {
        ...input.patch,
        overflowed: true,
      });
    },
  };
}

/**
 * `AccessGate` refused the agent's call (KD-4, KD-5, DC-3): no call started, and the agent fails with the
 * verdict's reason by `failResult`, as on `model_error` — no pause. Every reason but `owner_disabled` is
 * written to the audit first (KD-6, plan Notes 3): a failing hook rejects, and the runtime repeats the step.
 */
export async function refusedResult(input: {
  readonly agent: Pick<BaseAgent, 'history' | 'sessions' | 'attention'>;
  readonly ctx: StepContext;
  readonly stepKind: string;
  readonly startedAt: number;
  /** The model of the refused call (the session's). */
  readonly model: string;
  readonly refusal: ModelRefusal;
  readonly audit: AccessAudit;
  readonly writeEntries: (
    effects: StepEffects,
  ) => Promise<readonly NewHistoryEntry[]>;
  readonly patch: SessionPatch;
}): Promise<StepResult> {
  const { ctx, model, refusal } = input;
  await auditRefusal(input.audit, ctx, model, refusal);
  ctx.logger.info(
    'agent step finished',
    stepLogFields(ctx, input.stepKind, input.startedAt, 'fail', {
      model,
      ...refusalFields(refusal),
    }),
  );
  return failResult({
    agent: input.agent,
    ctx,
    reason: refusal.reason,
    model,
    message: `Agent ${ctx.taskId}: ${modelRefusalMessage(agentOwner(ctx), model, refusal)}`,
    writeEntries: input.writeEntries,
    patch: input.patch,
  });
}

/**
 * Ends a step whose model call gave no answer, for a model and a compaction step alike: a refusal of `AccessGate` and
 * a provider error fail the agent; the first context overflow only marks the session and the step continues.
 */
export async function failedCallResult(input: {
  readonly agent: Pick<
    BaseAgent,
    'history' | 'sessions' | 'conversationRows' | 'attention' | 'audit'
  >;
  readonly ctx: StepContext;
  readonly stepKind: string;
  readonly startedAt: number;
  readonly session: Pick<Session, 'model' | 'lastInputTokens' | 'overflowed'>;
  readonly result: ModelError | ModelNotStarted;
  /** Writes the entries the step still owes and returns them. */
  readonly writeEntries: () => Promise<readonly NewHistoryEntry[]>;
  /** The session fields the step still owes; a failure resets the turn counter over them. */
  readonly patch: SessionPatch;
}): Promise<StepResult> {
  const { result, ...step } = input;
  const { agent, ctx, session } = step;
  if (result.kind === 'not_started') {
    return refusedResult({
      ...step,
      model: session.model,
      refusal: result.verdict,
      audit: agent.audit,
    });
  }
  if (
    result.reason === FAILURE_REASONS.context_overflow &&
    !session.overflowed
  ) {
    return overflowResult(step);
  }
  ctx.logger.info(
    'agent step finished',
    stepLogFields(ctx, step.stepKind, step.startedAt, 'fail', {
      reason: result.reason,
      provider: result.provider,
      statusCode: result.statusCode,
    }),
  );
  return failResult({
    ...step,
    reason: result.reason,
    model: session.model,
    message: modelErrorMessage(session.model, result),
  });
}

/** Audits a refused model call; a disabled account's refusal is not audited. */
export async function auditRefusal(
  audit: AccessAudit,
  ctx: StepContext,
  model: string,
  refusal: ModelRefusal,
): Promise<void> {
  if (refusal.reason === FAILURE_REASONS.owner_disabled) return;
  await audit(modelDeniedEntry(agentOwner(ctx), model, refusal));
}

/** The fields of the `agent step finished` record (rule 3 of the plan). */
export function stepLogFields(
  ctx: StepContext,
  stepKind: string,
  startedAt: number,
  outcome: StepResult['outcome'],
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    stepKind,
    agentId: ctx.taskId,
    rootId: ctx.rootId,
    ownerId: ctx.ownerId,
    stepNo: ctx.stepNo,
    outcome,
    ...extra,
    durationMs: Date.now() - startedAt,
  };
}
