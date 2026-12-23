import {
  AgentFailureReasonSchema,
  type AttentionEvent,
  type ChipRecord,
  choosesTrainer,
  chosenRecords,
  type FileSummary,
  HistoryEventSchema,
  inPlanMode,
  type Mention,
} from '@overture-os/contracts';
import type { SessionPatch } from '@overture-os/db';
import type {
  StepContext,
  StepEffects,
  StepResult,
} from '@overture-os/runtime';

import type { AccessAudit } from '../../access-gate';
import { signalConversation } from '../../session/conversation-signal';
import type { HistoryEntry } from '../../session/history-entries';
import {
  modelDeniedEntry,
  type ModelRefusal,
  modelRefusalMessage,
  refusalFields,
} from '../../model/model-client';
import type { AgentTurnMessage } from '../../model/mastra-turn';
import {
  buildProviderMessages,
  envelope,
  escapeData,
  MODEL_AUTHOR,
} from '../../model/provider-messages';
import { sentLine } from './turn-context';
import type { NewHistoryEntry } from '../../session/history';
import type { Session } from '../../session/sessions';
import type { BaseAgent } from '../base-agent';
import { agentOwner, type SessionHistory } from '../agent-state';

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
 * A record chosen for a message as the model reads it (KD-4): its id, kind and name; a skill is to be read with
 * `read_skill` (plugins design-skills.md, KD-6).
 */
function chosenLine(record: ChipRecord): string {
  return record.kind === 'skill'
    ? `[The user chose the skill "${record.name}": read it with read_skill]`
    : `[The user chose a record: ${record.kind} ${record.id} "${record.name}"]`;
}

/** The line after the text of a message sent in plan mode (turn-context KD-4). */
const PLAN_MODE_LINE =
  '[Plan mode: changing actions are unavailable until the user approves. First propose the order of steps with propose_steps; after approval all tools become available. Answer in text if no change is needed]';

/** The line after the text of a message that asks for the test-run trainer. */
const TRAINER_LINE =
  '[The user chose to create and test a new agent: start the trainer with start_trainer instead of doing the task yourself. If start_trainer is not among your tools after the steps are approved, the trainer was already started for this message]';

/**
 * What the model reads of a message's mention (composer-context DC-3): its kind and title, then its snapshot in the
 * data envelope, the name of the file holding it, or that it is unavailable. The title and the file name are
 * escaped like envelope data: another person or a model may have written them.
 */
function mentionText(mention: Mention, files: readonly FileSummary[]): string {
  if (mention.title === null)
    return `[The user mentioned a ${mention.kind} that is unavailable to them: nothing of it is known]`;
  const title = escapeData(mention.title);
  const named = `The user mentioned the ${mention.kind} "${title}"`;
  if (mention.text !== null)
    return `[${named}; its text when the message was sent:]\n${envelope(`mentioned ${mention.kind} "${mention.title}"`, MODEL_AUTHOR, mention.text)}`;
  const file = files.find((candidate) => candidate.id === mention.fileId);
  return `[${named}; its text when the message was sent is the file "${escapeData(file?.name ?? '')}" (id ${mention.fileId ?? ''}): read it with read_file before answering]`;
}

/**
 * The entries as the model reads them, taken in order: a task or a message carries the time it was sent before its
 * text (turn-context KD-1), in `startZone` until a platform message names another zone and in that one after it, a
 * line per chosen record after the text, a line per mention after that (composer-context DC-3), the trainer's line when
 * it asks for the trainer and the plan mode line last when it was sent in plan mode (KD-4).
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
      const marked = [
        entry.content.text,
        ...chosenRecords(tools).map(chosenLine),
        ...mentions.map((mention) => mentionText(mention, files)),
        ...(choosesTrainer(tools) ? [TRAINER_LINE] : []),
        ...(inPlanMode(tools) ? [PLAN_MODE_LINE] : []),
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
 * zone the send times are shown in from the start (turn-context KD-1); `toolResultPreviewChars` —
 * the compaction with the overflow mark shows long tool results by their start (KD-5).
 */
export function providerMessagesOf(
  view: SessionHistory,
  shown: readonly HistoryEntry[],
  options: {
    readonly timeZone: string;
    readonly toolResultPreviewChars?: number;
  },
): AgentTurnMessage[] {
  const { forkPrefix } = view;
  const { timeZone, toolResultPreviewChars } = options;
  return buildProviderMessages({
    ...(toolResultPreviewChars === undefined ? {} : { toolResultPreviewChars }),
    ...(forkPrefix === undefined
      ? {}
      : {
          forkPrefix: {
            ...forkPrefix,
            entries: asModelReads(forkPrefix.entries, timeZone),
          },
        }),
    entries: asModelReads([...view.entries, ...shown], timeZone),
  });
}

/**
 * The `failed` event that ends the turn in the history: it names the model of the failed call (turn-context KD-8), or
 * `null` when the runtime failed the task.
 */
export function failedEvent(
  reason: string,
  model: string | null,
): NewHistoryEntry {
  return {
    kind: 'event',
    content: { event: HistoryEventSchema.enum.failed, reason, model },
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
export function overflowResult(input: {
  readonly agent: Pick<BaseAgent, 'history' | 'sessions'>;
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
      await agent.sessions.overflowed(ctx.taskId, input.patch);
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

/**
 * Calls the model; a cancel of the step (the signal aborted) gives `undefined` — the runtime rejects
 * the result of a step that is no longer current, so the step ends without writes.
 */
export async function callUnlessAborted<T>(
  ctx: StepContext,
  call: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await call();
  } catch (error) {
    if (!ctx.signal.aborted) throw error;
    ctx.logger.info('model step abandoned without writes', {
      agentId: ctx.taskId,
      stepNo: ctx.stepNo,
      signalReason: String(ctx.signal.reason),
    });
    return undefined;
  }
}

/** The blocks of a step's system text, each `null` when empty (step-prompt-block.md). */
interface StepBlocks {
  /** The administrator's instruction (agent-guidance KD-3); the compaction step passes `null`. */
  readonly organisation: string | null;
  /** The task owner's instruction; the compaction step passes `null`. */
  readonly personal: string | null;
  /** The preloaded skills (plugins design-skills.md, KD-4); the compaction step passes `null`. */
  readonly skills: string | null;
  readonly memory: string | null;
  /** The date, zone and name of the turn (turn-context KD-1): never empty, the last block. */
  readonly turn: string;
}

/**
 * The system text of a step (step-prompt-block.md; self-learning design-memory.md KD-3; agent-guidance KD-3;
 * plugins design-skills.md KD-4): the definition's prompt, then each block after an empty line in a fixed order,
 * from the most constant to the most live — the organisation's instruction, the owner's instruction, the
 * preloaded skills, memory, then the turn context (turn-context KD-1) — so the start of the text stays the same
 * from step to step. The model step and the compaction step both build their `instructions` here; the compaction
 * passes no instruction and no skills.
 */
export function withStepBlocks(prompt: string, blocks: StepBlocks): string {
  return [
    prompt,
    blocks.organisation,
    blocks.personal,
    blocks.skills,
    blocks.memory,
    blocks.turn,
  ]
    .filter((part) => part !== null)
    .join('\n\n');
}
