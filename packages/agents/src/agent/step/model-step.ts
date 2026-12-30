import {
  CHILD_FINISHED_KIND,
  isCodeRunCall,
  MESSAGE_CONVERSATION_TOOL,
  RecordToolSchema,
} from '@overture-os/contracts';
import type { SessionPatch } from '@overture-os/db';
import {
  isFinished,
  type StepContext,
  type StepResult,
} from '@overture-os/runtime';

import { agentTasksOf, scriptTasksOf } from '../../session/task-tree';
import { modelErrorMessage } from '../../model/model-client';
import type { AgentToolCall } from '../../model/mastra-turn';
import type { NewHistoryEntry } from '../../session/history';
import type { RequestTool } from '../../session/history-entries';
import type { Session } from '../../session/sessions';
import { callTargetOf, isLocalAction } from '../../tools/tool-registry';
import type { BaseAgent } from '../base-agent';
import { callPurposeOf } from './offered-tools';
import { stepEntries, type StepRequest } from './step-request';
import { addressOf } from './turn-tools';
import {
  FAILURE_REASONS,
  failResult,
  stepLogFields,
  overflowResult,
  previewEntries,
  providerMessagesOf,
  refusedResult,
  type StepPrelude,
} from './step-common';
import { startText } from '../rules/request-start';
import {
  type EndOfTurn,
  type EndOfTurnInput,
  goesOnFromCut,
  remindedOfReport,
  noticeContent,
} from '../rules/turn-rules';
import { agentOwner, type SessionHistory } from '../agent-state';

/** The step kind in the step log. */
const STEP_KIND = 'model';

/** The tools whose call may set an agent on the user's computer to work. */
const REACHES_AGENT: ReadonlySet<string> = new Set([
  RecordToolSchema.enum.start_agent,
  RecordToolSchema.enum.message_agent,
  MESSAGE_CONVERSATION_TOOL,
]);

/**
 * Calls the model; a cancel of the step (the signal aborted) gives `undefined`. The step wrote its messages before the
 * call, so it ends without writes and loses none of them, even where a shutdown commits its result.
 */
async function callUnlessAborted<T>(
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

/** After the call the step owes no entry: its debt was written before the call (KD-1). */
const writtenBeforeCall = async (): Promise<readonly NewHistoryEntry[]> => [];

/**
 * The journal fields of an answered model call (FR-07, AC-07.1, DC-10): the tools the model was shown,
 * the tools it chose in order, how many calls are direct and how many are `run_code`, and the cut-off
 * flag. Names only — never argument values (NFR-01). Calls made from inside a script are not counted here.
 */
function answerFields(
  tools: readonly RequestTool[],
  answer: {
    readonly toolCalls: readonly AgentToolCall[];
    readonly cutOff: boolean;
  },
): Record<string, unknown> {
  const toolsChosen = answer.toolCalls.map((call) => call.toolName);
  const runCodeCalls = toolsChosen.filter((name) =>
    isCodeRunCall(name, null),
  ).length;
  return {
    toolsShown: tools.length,
    toolNamesShown: tools.map((tool) => tool.name),
    toolsChosen,
    directCalls: toolsChosen.length - runCodeCalls,
    runCodeCalls,
    cutOff: answer.cutOff,
  };
}

/** Children of the agent, its background scripts among them, that keep its turn from ending. */
export interface ChildrenInFlight {
  /** Children not finished yet. */
  readonly unfinished: number;
  /** `child_finished` notices pending beyond this step's messages (Notes 6). */
  readonly pending: number;
}

/**
 * What the agent knows of the model's answer without tool calls when it ends its turn; `continues` — this step
 * continues the finished agent (its prelude writes `continued`), read only by `DeepAgent`; `turnEnded` — the agent's
 * previous answer had no calls, so nobody waited for it when the step began, and `goesOnFromCut` — the model was asked
 * to go on from a cut-off answer (`goesOnFromCut` in `turn-rules.ts`), both read only by `ChatAgent`;
 * `remindedOfReport` — the run was already asked for its report document, read only by `DeepAgent`.
 */
export type TurnAnswer = Pick<
  EndOfTurnInput,
  'answerFields' | 'text' | 'cutOff'
> & {
  readonly continues: boolean;
  readonly turnEnded: boolean;
  readonly goesOnFromCut: boolean;
  readonly remindedOfReport: boolean;
};

/** How a turn ends, with the children the agent counted for it (the step log names them). */
export interface TurnEnd {
  readonly ending: EndOfTurn;
  readonly inFlight: ChildrenInFlight;
}

/** Children not finished yet, and `child_finished` notices pending beyond this step's messages (Notes 6). */
export async function childrenInFlight(
  agent: Pick<BaseAgent, 'tasks' | 'inbox'>,
  ctx: StepContext,
): Promise<ChildrenInFlight> {
  const tree = await agent.tasks.listTree(ctx.rootId, agentOwner(ctx));
  const unfinished = [
    ...agentTasksOf(tree).filter((task) => task.parentId === ctx.taskId),
    ...scriptTasksOf(tree, ctx.taskId),
  ].filter((task) => !isFinished(task.status)).length;
  const delivered = new Set(ctx.messages.map((message) => message.messageId));
  const pendingMessages = await agent.inbox.listPending(
    ctx.taskId,
    agentOwner(ctx),
  );
  const pending = pendingMessages.filter(
    (message) =>
      message.kind === CHILD_FINISHED_KIND && !delivered.has(message.messageId),
  ).length;
  return { unfinished, pending };
}

/**
 * The model step of an agent, called by `BaseAgent.modelStep` (design-agents.md: KD-1, KD-2, KD-6, step choice
 * d3–d4, end of turn, Flow 1, Flow 2, DC-1, DC-3, DC-4, Invariants 4, 6): the delivered
 * messages, one model call, the answer with its open calls. `request` — what the step read of the state and the tools
 * (`readStepRequest`); `prelude` — what the agent writes first (continuation, interrupt).
 *
 * - The turn limit spent → `fail` `turn_limit`, the delivered messages written before the `failed` event; the model is
 *   told nothing, so neither a start nor a change is written.
 * - Otherwise the step's entries (`stepEntries`), their session fields and a start just built are written by
 *   `ctx.guardWithDelivery` before the call (runtime-fixes KD-1); fenced → `continue` without a call or a write.
 *   Then the model of the session
 *   (Invariant 6) gets the history and the step's tools. A provider that keeps failing → `fail`
 *   `model_error`; a call `AccessGate` refused → `fail` with the verdict's reason, the model not called.
 *   Each failure closes the session and resets the turn counter (DC-1).
 * - An answer with calls is written with them: they are open (`requested`) until their results;
 *   `continue`, the tool step runs them. An answer without calls ends the turn (`endOfTurn`): `wait`, a notice and `continue`, or
 *   `complete` with `{ report, document }`, the session closed and its counter reset; or, where the turn needed an answer
 *   and the model gave an empty one, `fail` `empty_answer`, the answer not written. How the turn ends is the agent's
 *   (`endOfTurn`), as is the turn counter after the delivered
 *   messages (`turnsAfterDelivery`).
 * - The first provider overflow (`context_overflow` with the session's mark clear) → `continue`: the commit sets
 *   the mark, so the next step compacts with previews (context-compaction KD-1), or fails with `context_overflow`
 *   when a compaction had no answer after it; with the mark set it fails like any `model_error` (runtime-fixes KD-5).
 * - Every commit writes the turn counter and `last_input_tokens` of the call (KD-7), and clears the overflow mark.
 */
export async function runModelStep(
  agent: BaseAgent,
  ctx: StepContext,
  session: Session,
  /** The history the model sees, as the agent holds it. */
  view: SessionHistory,
  request: StepRequest,
  prelude?: StepPrelude,
): Promise<StepResult> {
  const { audit } = agent;
  const startedAt = Date.now();
  // The run's definition comes from its version only, never from the library now (ADR-0017; KD-6).
  const { answerFields: askedFields } = agent.input;
  const { definition } = agent;
  const turns = agent.turnsAfterDelivery(
    prelude?.patch.turns ?? session.turns,
    ctx.messages,
  );
  const { delivered, state } = request;
  const writePrelude = async (): Promise<readonly NewHistoryEntry[]> =>
    prelude === undefined ? [] : prelude.write();
  const basePatch: SessionPatch = { ...prelude?.patch };

  // The version's `maxTurns` is spent: the step fails instead of calling the model.
  if (turns >= definition.maxTurns) {
    ctx.logger.info(
      'agent step finished',
      stepLogFields(ctx, STEP_KIND, startedAt, 'fail', {
        reason: FAILURE_REASONS.turn_limit,
        turns,
      }),
    );
    return failResult({
      agent,
      ctx,
      reason: FAILURE_REASONS.turn_limit,
      model: session.model,
      message: `Agent ${definition.name} used all ${definition.maxTurns} turns of its assignment`,
      writeEntries: async () => [...(await writePrelude()), ...delivered],
      patch: basePatch,
    });
  }

  const shown = previewEntries(
    view.lastSeq,
    stepEntries(prelude?.entries ?? [], request),
  );
  // KD-1 (runtime-fixes design-steps.md): the step's debt and its session fields lie in history before the
  // call, with the messages marked delivered; an interrupt or a stop during the call then finds the question
  // written, and a step repeated after a restart gets no message again. The start and the change lie there too, so what
  // the model was told is known whatever the call ends in. The commit writes only the answer.
  const debt = await ctx.guardWithDelivery(async () => {
    await agent.history.append(
      ctx.taskId,
      stepEntries(await writePrelude(), request),
    );
    await agent.sessions.turnPrepared(
      ctx.taskId,
      state.kind === 'built'
        ? { ...basePatch, requestStart: state.start }
        : basePatch,
      turns,
    );
  });
  if (debt.outcome === 'fenced') {
    ctx.logger.info(
      'agent step finished',
      stepLogFields(ctx, STEP_KIND, startedAt, 'continue', {
        fenced: true,
        deliveredMessages: ctx.messages.length,
      }),
    );
    return { outcome: 'continue' };
  }
  const takenCallIds = await agent.messageRows.callIds(ctx.taskId);
  const result = await callUnlessAborted(ctx, () =>
    agent.callModel({
      ownerId: agentOwner(ctx),
      rootId: ctx.rootId,
      taskId: ctx.taskId,
      agentName: definition.name,
      model: session.model,
      reasoning: session.reasoning,
      instructions: startText(state.start),
      messages: providerMessagesOf(view, shown, {
        timeZone: state.start.timeZone,
        startSeq: state.start.seq,
        startTools: state.start.tools,
        reportPathOf: (agentId) => agent.reportPath(agentId),
      }),
      takenCallIds,
      tools: request.list,
      streamsText: true,
      signal: ctx.signal,
      logger: ctx.logger,
      payerId: agent.caller.payerId,
      purpose: callPurposeOf(STEP_KIND, request.attendance),
      verdict: agent.compaction.verdict,
    }),
  );
  if (result === undefined) return { outcome: 'continue' };

  if (result.kind === 'not_started') {
    return refusedResult({
      agent,
      ctx,
      stepKind: STEP_KIND,
      startedAt,
      model: session.model,
      refusal: result.verdict,
      audit,
      writeEntries: writtenBeforeCall,
      patch: {},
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
      writeEntries: writtenBeforeCall,
      patch: {},
    });
  }
  if (result.kind === 'model_error') {
    ctx.logger.info(
      'agent step finished',
      stepLogFields(ctx, STEP_KIND, startedAt, 'fail', {
        reason: result.reason,
        provider: result.provider,
        statusCode: result.statusCode,
      }),
    );
    return failResult({
      agent,
      ctx,
      reason: result.reason,
      model: session.model,
      message: modelErrorMessage(session.model, result),
      writeEntries: writtenBeforeCall,
      patch: {},
    });
  }

  const counted = turns + 1;
  // A model answer ends an overflow (KD-5): the mark is cleared, and the log shows the recovery.
  const answered = {
    ...answerFields(request.list, result),
    overflowCleared: session.overflowed,
  };
  const onComputer = new Set([
    ...REACHES_AGENT,
    ...request.tools.tools.filter(isLocalAction).map((tool) => tool.name),
  ]);
  const installationId = result.toolCalls.some((call) =>
    onComputer.has(call.toolName),
  )
    ? await addressOf(agent, ctx, delivered)
    : null;
  const answerEntry: NewHistoryEntry = {
    kind: 'model_answer',
    content: {
      generationId: result.generationId,
      text: result.text,
      toolCalls: result.toolCalls.map((call) => ({
        callId: call.toolCallId,
        // A name the step's tools lack stays as the model wrote it: the tool step refuses it. A tool not loaded yet
        // is among them, so a call of it keeps its server and meets its own rule.
        ...callTargetOf(request.tools.tools, call.toolName),
        args: call.args,
        ...(installationId !== null && onComputer.has(call.toolName)
          ? { installationId }
          : {}),
      })),
      // The parts go back to the same model on the next calls (turn-context KD-3); an answer without them keeps none.
      ...(result.reasoning.length === 0
        ? {}
        : { reasoning: [...result.reasoning] }),
      ...(result.parts === undefined ? {} : { parts: [...result.parts] }),
      firstTokenAt: result.firstTokenAt,
    },
  };
  const callPatch: SessionPatch = {
    turns: counted,
    lastInputTokens: result.usage.inputTokens,
    overflowed: false,
  };
  const writeAnswer = async (
    after: readonly NewHistoryEntry[],
    patch: SessionPatch,
  ): Promise<void> => {
    await agent.history.append(ctx.taskId, [answerEntry, ...after]);
    await agent.conversationRows.update(ctx.taskId, patch);
  };
  // An answer that ends the root's turn calls the user (live-feed KD-4); a subagent's answer does not.
  const writeTurnEnd = async (patch: SessionPatch): Promise<void> => {
    await writeAnswer([], patch);
    if (ctx.parentId !== null) return;
    await agent.attention(ctx, 'answer');
    await agent.news.answered({
      rootId: ctx.rootId,
      ownerId: agentOwner(ctx),
    });
  };

  if (result.toolCalls.length > 0) {
    ctx.logger.info(
      'agent step finished',
      stepLogFields(ctx, STEP_KIND, startedAt, 'continue', {
        toolCalls: result.toolCalls.length,
        turns: counted,
        ...answered,
      }),
    );
    return {
      outcome: 'continue',
      commit: () => writeAnswer([], callPatch),
    };
  }

  const entries = [...view.entries, ...shown];
  const { ending, inFlight } = await agent.endOfTurn(ctx, {
    answerFields: (askedFields ?? []).map((field) => field.name),
    text: result.text,
    cutOff: result.cutOff,
    continues: prelude?.patch.closed === false,
    turnEnded:
      view.entries.findLast((entry) => entry.kind === 'model_answer')?.content
        .toolCalls.length === 0,
    goesOnFromCut: goesOnFromCut(entries),
    remindedOfReport: remindedOfReport(entries),
  });

  switch (ending.kind) {
    case 'empty_answer':
      ctx.logger.info(
        'agent step finished',
        stepLogFields(ctx, STEP_KIND, startedAt, 'fail', {
          reason: FAILURE_REASONS.empty_answer,
          turns: counted,
          ...answerFields(request.list, result),
        }),
      );
      return failResult({
        agent,
        ctx,
        reason: FAILURE_REASONS.empty_answer,
        model: session.model,
        message: `Model ${session.model} returned an empty answer, without text or tool calls`,
        writeEntries: writtenBeforeCall,
        patch: {},
      });
    case 'wait':
      ctx.logger.info(
        'agent step finished',
        stepLogFields(ctx, STEP_KIND, startedAt, 'wait', {
          turns: counted,
          unfinishedChildren: inFlight.unfinished,
          pendingChildNotices: inFlight.pending,
          ...answered,
        }),
      );
      return {
        outcome: 'wait',
        commit: () => writeTurnEnd(callPatch),
      };
    case 'notice':
      if (ending.missingReport !== undefined) {
        // Each answer refused for lacking the final subagent's completed answer.
        ctx.logger.info('deep agent reminded of the final subagent report', {
          agentId: ctx.taskId,
          rootId: ctx.rootId,
          ownerId: ctx.ownerId,
          stepNo: ctx.stepNo,
          finalSubagent: ending.missingReport,
        });
      }
      ctx.logger.info(
        'agent step finished',
        stepLogFields(ctx, STEP_KIND, startedAt, 'continue', {
          notice: true,
          turns: counted,
          ...answered,
        }),
      );
      return {
        outcome: 'continue',
        commit: () =>
          writeAnswer(
            [{ kind: 'notice', content: noticeContent(ending) }],
            callPatch,
          ),
      };
    case 'complete':
      ctx.logger.info(
        'agent step finished',
        stepLogFields(ctx, STEP_KIND, startedAt, 'complete', {
          turns: counted,
          ...answered,
        }),
      );
      return {
        outcome: 'complete',
        result: { report: ending.report, document: ending.document },
        commit: () => writeTurnEnd({ ...callPatch, turns: 0, closed: true }),
      };
  }
}
