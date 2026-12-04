import { HistoryEventSchema } from '@overture-os/contracts';
import type { SessionPatch } from '@overture-os/db';
import type { StepContext, StepResult } from '@overture-os/runtime';

import { summaryFileList } from '../../files/agent-files';
import { modelErrorMessage } from '../../model/model-client';
import type { NewHistoryEntry } from '../../session/history';
import type { Session } from '../../session/sessions';
import { memoryBlock } from '../../tools/memory/memory-tools';
import { summaryTaskList } from '../../tools/task-list/task-list-rules';
import type { BaseAgent } from '../base-agent';
import { entriesOf } from './deliver';
import { messageMarksOf, offeredTools } from './offered-tools';
import { stepToolsOf, type TurnTools } from './turn-tools';
import { readToolResultSettings } from '../../tools/results/large-result';
import {
  callUnlessAborted,
  FAILURE_REASONS,
  failResult,
  logStep,
  overflowResult,
  previewEntries,
  providerMessagesOf,
  refusedResult,
  type StepPrelude,
  withStepBlocks,
} from './step-common';
import { readTurnContext } from './turn-context';
import { agentOwner, type SessionHistory } from '../agent-state';

/** The step kind in the step log. */
const STEP_KIND = 'compaction';

/** The request that follows the history in the compaction call (FR-27). */
const COMPACTION_REQUEST =
  'The conversation above is getting too long. Write a summary of it that replaces it for you from now on. ' +
  'Keep the task, what the employee and other agents asked, every decision made, the facts found with ' +
  'their sources, the agents you started and their results, and what is left to do. ' +
  'Answer with the summary text only; do not call tools.';

/** The compaction threshold, in tenths of the model's context window (context-window KD-3): 90%. */
const THRESHOLD_TENTHS_OF_WINDOW = 9;

/** The compaction threshold of a model with no context window (context-window KD-3). */
const THRESHOLD_WITHOUT_WINDOW = 200_000;

/**
 * The compaction threshold of a model (context-window KD-3): 90% of its context window rounded up to a whole
 * token — `last_input_tokens` is whole and the forced compaction writes the threshold into it (KD-4) — or
 * 200 000 tokens when the model has no window. Integer arithmetic keeps `0.9 * 70` from becoming 63.000…01.
 */
export function compactionThreshold(window: number | null): number {
  return window === null
    ? THRESHOLD_WITHOUT_WINDOW
    : Math.ceil((window * THRESHOLD_TENTHS_OF_WINDOW) / 10);
}

/**
 * Whether the next step compacts the history (KD-7, step choice d2): the input tokens
 * of the last model call reached the step's compaction threshold.
 */
export function compactionDue(
  session: Pick<Session, 'lastInputTokens'>,
  threshold: number,
): boolean {
  return (
    session.lastInputTokens !== null && session.lastInputTokens >= threshold
  );
}

/** What the compaction step's log record names besides the agent and the conversation (context-window NFR-01). */
function thresholdOf(
  agent: Pick<BaseAgent, 'compaction'>,
  session: Pick<Session, 'model'>,
): Record<string, unknown> {
  return {
    model: session.model,
    contextWindowTokens: agent.compaction.window,
    compactionThreshold: agent.compaction.threshold,
  };
}

/**
 * The compaction step of an agent, called by `BaseAgent.compactionStep`; `prelude` — what the agent writes first
 * (continuation). Design-agents.md: KD-1, KD-7, FR-27, DC-1, Invariant 5: the model of
 * the session summarizes the history it sees; the step writes a `compaction` entry with the summary
 * and the `seq` it covers, the `compacted` event, then the delivered messages (KD-1), clears
 * `last_input_tokens` and returns `continue`. The call is not a turn (DC-1). Earlier entries stay:
 * the model sees the summary and what follows it, the employee reads the whole history. An empty summary
 * compacts nothing (agent-harness KD-7): the prelude and the delivered messages are written, `last_input_tokens`
 * is cleared, and the step returns `continue` without a `compaction` entry or `compacted` event.
 * With the session's overflow mark set the call shows tool results longer than `previewChars` by their start
 * (runtime-fixes KD-5); a first overflow of this call sets the mark and compacts again, with the mark it fails.
 */
export async function runCompactionStep(
  agent: BaseAgent,
  ctx: StepContext,
  session: Session,
  /** The history the model sees, as the agent holds it. */
  view: SessionHistory,
  /** The tools of the agent's turn. */
  turn: TurnTools,
  prelude?: StepPrelude,
): Promise<StepResult> {
  const { modelClient, audit, history, messageRows, sessionRows } = agent;
  const startedAt = Date.now();
  const { definition } = agent;
  const delivered = await entriesOf(agent, ctx);
  // The summary covers the prelude: it is written before the summary; the delivered messages follow it.
  const shown = previewEntries(view.lastSeq, prelude?.entries ?? []);
  // The model step's system text without the instructions (design-memory.md KD-3, agent-guidance KD-3).
  const memory = await memoryBlock(agent, agent.caller, ctx.logger);
  // The marks of the root's last message, read once for the turn context and the offer. A message this step
  // delivers is written only in its commit, so they are of the last message written before it.
  const marks = await messageMarksOf(agent, ctx);
  // The same turn context as the model step's (turn-context KD-1, DD §AC FR-01).
  const context = await readTurnContext(agent, ctx, marks.scheduleId);
  // History holds tool calls, and the provider takes them only with the tools defined: the same tools a model
  // step would offer now (`offeredTools`); the summary calls no tool.
  const step = await stepToolsOf(agent, ctx, turn, view);
  const sessionTools = await offeredTools(agent, ctx, {
    tools: step.offered,
    marks,
  });
  // The task list goes after the summary (design-task-list.md KD-4): the tool results that showed it are
  // compacted away. Only this session's steps write it, so the list read now is the one at the compaction.
  const tasks = summaryTaskList(await agent.sessionTaskRows.list(ctx.taskId));
  // The agent's files go after it (conversation-files KD-5, AC-03.3): the entries that named them are compacted away.
  const files = summaryFileList(
    await agent.files.listOfAgent(ctx.taskId, ctx.rootId, agentOwner(ctx)),
  );
  // After an overflow the model sees long tool results by their start (runtime-fixes KD-5); the history stays whole.
  const previewChars = session.overflowed
    ? (await readToolResultSettings(agent.settingsRows)).previewChars
    : undefined;
  if (previewChars !== undefined) {
    ctx.logger.info('compaction after an overflow shows tool result previews', {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId: ctx.ownerId,
      stepNo: ctx.stepNo,
      model: session.model,
      previewChars,
    });
  }

  const result = await callUnlessAborted(ctx, () =>
    modelClient.call({
      ownerId: agentOwner(ctx),
      rootId: ctx.rootId,
      taskId: ctx.taskId,
      agentName: definition.name,
      model: session.model,
      // A summary needs no reasoning: the compaction call never pays for it, whatever the conversation's level.
      reasoning: 'off',
      // The compaction does not work for the employee: no instruction block (agent-guidance KD-3) and no
      // preloaded skills (plugins design-skills.md, KD-4).
      instructions: withStepBlocks(definition.prompt, {
        organisation: null,
        personal: null,
        skills: null,
        memory,
        turn: context.block,
      }),
      messages: [
        ...providerMessagesOf(view, shown, {
          timeZone: context.timeZone,
          ...(previewChars === undefined
            ? {}
            : { toolResultPreviewChars: previewChars }),
        }),
        { role: 'user', content: COMPACTION_REQUEST },
      ],
      tools: sessionTools,
      // The summary is not an answer the employee reads: its parts do not go to the hook.
      streamsText: false,
      signal: ctx.signal,
      logger: ctx.logger,
      training: agent.caller.training,
    }),
  );
  if (result === undefined) return { outcome: 'continue' };

  // The compaction call is not a turn (DC-1).
  const turns = agent.turnsAfterDelivery(
    prelude?.patch.turns ?? session.turns,
    ctx.messages,
  );
  const writePrelude = async (): Promise<readonly NewHistoryEntry[]> =>
    prelude === undefined ? [] : prelude.write();

  // The entries a step that compacts nothing still owes: the prelude, then the delivered messages.
  const writeOwedEntries = async (): Promise<NewHistoryEntry[]> => [
    ...(await writePrelude()),
    ...delivered,
  ];
  if (result.kind === 'not_started') {
    return refusedResult({
      agent,
      ctx,
      stepKind: STEP_KIND,
      startedAt,
      model: session.model,
      refusal: result.verdict,
      audit,
      writeEntries: writeOwedEntries,
      patch: { ...prelude?.patch },
    });
  }
  if (
    result.kind === 'model_error' &&
    result.reason === FAILURE_REASONS.context_overflow &&
    !session.overflowed
  ) {
    return overflowResult({
      agent,
      ctx,
      stepKind: STEP_KIND,
      startedAt,
      session,
      writeEntries: writeOwedEntries,
      patch: { ...prelude?.patch, turns },
    });
  }
  if (result.kind === 'model_error') {
    logStep(ctx, STEP_KIND, startedAt, 'fail', {
      reason: result.reason,
      provider: result.provider,
      statusCode: result.statusCode,
    });
    return failResult({
      agent,
      ctx,
      reason: result.reason,
      message: modelErrorMessage(session.model, result),
      writeEntries: writeOwedEntries,
      patch: { ...prelude?.patch },
    });
  }

  const patch: SessionPatch = {
    ...prelude?.patch,
    turns,
    lastInputTokens: null,
  };
  const answer = result.text.trim();
  if (answer === '') {
    // agent-harness KD-7: an empty summary would hide the whole history, so nothing is compacted; the
    // step writes what it owes and clears `lastInputTokens`, so the next step is the model, not a compaction.
    ctx.logger.warn('compaction returned an empty summary', {
      agentId: ctx.taskId,
      stepNo: ctx.stepNo,
      model: session.model,
    });
    logStep(ctx, STEP_KIND, startedAt, 'continue', {
      ...thresholdOf(agent, session),
      emptySummary: true,
      turns,
    });
    return {
      outcome: 'continue',
      commit: async () => {
        await history.append(ctx.taskId, await writeOwedEntries());
        await sessionRows.update(ctx.taskId, patch);
      },
    };
  }
  if (result.toolCalls.length > 0) {
    ctx.logger.warn('compaction answer had tool calls; they are ignored', {
      agentId: ctx.taskId,
      toolCalls: result.toolCalls.length,
    });
  }

  // The code appends the lists, so the model cannot distort them (design-task-list.md Flow 2).
  const summary = [answer, tasks, files]
    .filter((part) => part !== null)
    .join('\n\n');
  logStep(ctx, STEP_KIND, startedAt, 'continue', {
    ...thresholdOf(agent, session),
    tasks: tasks !== null,
    files: files !== null,
    compactedInputTokens: session.lastInputTokens,
    turns,
    afterOverflow: session.overflowed,
  });
  return {
    outcome: 'continue',
    commit: async () => {
      // The prelude goes first in its own appends, so the summary knows the last `seq` it covers.
      await history.append(ctx.taskId, await writePrelude());
      const throughSeq = await messageRows.lastSeq(ctx.taskId);
      await history.append(ctx.taskId, [
        { kind: 'compaction', content: { summary, throughSeq } },
        {
          kind: 'event',
          content: { event: HistoryEventSchema.enum.compacted, reason: null },
        },
        ...delivered,
      ]);
      await sessionRows.update(ctx.taskId, patch);
    },
  };
}
