import {
  CHILD_FINISHED_KIND,
  isCodeRunCall,
  parseSettingsValue,
} from '@overture-os/contracts';
import type {
  SessionPatch,
  IdentityUsersRepository,
  SettingsRepository,
} from '@overture-os/db';
import {
  isFinished,
  type StepContext,
  type StepResult,
} from '@overture-os/runtime';

import { agentTasksOf } from '../../session/task-tree';
import { modelErrorMessage } from '../../model/model-client';
import type {
  AgentToolCall,
  AgentToolDefinition,
} from '../../model/mastra-turn';
import type { NewHistoryEntry } from '../../session/history';
import type { Session } from '../../session/sessions';
import { memoryBlock } from '../../tools/memory/memory-tools';
import { callTargetOf } from '../../tools/tool-registry';
import type { BaseAgent } from '../base-agent';
import { entriesOf } from './deliver';
import { messageMarksOf, offeredTools } from './offered-tools';
import { stepToolsOf, type TurnTools } from './turn-tools';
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
import { preloadBlock } from './skill-block';
import { readStateMessage } from './state-message';
import { readTurnContext } from './turn-context';
import {
  type EndOfTurn,
  type EndOfTurnInput,
  noticeContent,
} from '../rules/turn-rules';
import { agentOwner, type SessionHistory } from '../agent-state';

/** The step kind in the step log. */
const STEP_KIND = 'model';

/** After the call the step owes no entry: its debt was written before the call (KD-1). */
const writtenBeforeCall = async (): Promise<readonly NewHistoryEntry[]> => [];

/**
 * The journal fields of an answered model call (FR-07, AC-07.1, DC-10): the tools the model was shown,
 * the tools it chose in order, how many calls are direct and how many are `run_code`, and the cut-off
 * flag. Names only — never argument values (NFR-01). Calls made from inside a script are not counted here.
 */
function answerFields(
  tools: readonly AgentToolDefinition[],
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

/** Children of the agent that keep its turn from ending. */
export interface ChildrenInFlight {
  /** Children not finished yet. */
  readonly unfinished: number;
  /** `child_finished` notices pending beyond this step's messages (Notes 6). */
  readonly pending: number;
}

/**
 * What the agent knows of the model's answer without tool calls when it ends its turn; `continues` — this step
 * continues the finished agent (its prelude writes `continued`), read only by `DeepAgent`.
 */
export type TurnAnswer = Pick<
  EndOfTurnInput,
  'answerFields' | 'text' | 'cutOff'
> & { readonly continues: boolean };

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
  const unfinished = agentTasksOf(tree).filter(
    (task) => task.parentId === ctx.taskId && !isFinished(task.status),
  ).length;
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
 * messages, one model call, the answer with its open calls. `turn` — the tools of the agent's turn; `prelude` —
 * what the agent writes first (continuation, interrupt).
 *
 * - The turn limit spent → `fail` `turn_limit`, the delivered messages written before the `failed` event.
 * - Otherwise the prelude, the delivered messages and their session fields are written by
 *   `ctx.guardWithDelivery` before the call (runtime-fixes KD-1); fenced → `continue` without a call or a write.
 *   Then the model of the session
 *   (Invariant 6) gets the history and the step's tools. A provider that keeps failing → `fail`
 *   `model_error`; a call `AccessGate` refused → `fail` with the verdict's reason, the model not called.
 *   Each failure closes the session and resets the turn counter (DC-1).
 * - An answer with calls is written with them: they are open (`requested`) until their results;
 *   `continue`, the tool step runs them. An answer without calls ends the turn (`endOfTurn`): `wait`, a notice and `continue`, or
 *   `complete` with `{ report, document }`, the session closed and its counter reset. How the turn ends is the agent's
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
  turn: TurnTools,
  prelude?: StepPrelude,
): Promise<StepResult> {
  const { modelClient, audit } = agent;
  const startedAt = Date.now();
  // The run's definition comes from its version only, never from the library now (ADR-0017; KD-6).
  const { answerFields: askedFields } = agent.input;
  const { definition } = agent;
  const turns = agent.turnsAfterDelivery(
    prelude?.patch.turns ?? session.turns,
    ctx.messages,
  );
  const delivered = await entriesOf(agent, ctx);
  const writeStepEntries = async (): Promise<NewHistoryEntry[]> => [
    ...(prelude === undefined ? [] : await prelude.write()),
    ...delivered,
  ];
  const basePatch: SessionPatch = { ...prelude?.patch };

  // The version's `maxTurns` is spent: the step fails instead of calling the model.
  if (turns >= definition.maxTurns) {
    logStep(ctx, STEP_KIND, startedAt, 'fail', {
      reason: FAILURE_REASONS.turn_limit,
      turns,
    });
    return failResult({
      agent,
      ctx,
      reason: FAILURE_REASONS.turn_limit,
      model: session.model,
      message: `Agent ${definition.name} used all ${definition.maxTurns} turns of its assignment`,
      writeEntries: writeStepEntries,
      patch: basePatch,
    });
  }

  const shown = previewEntries(view.lastSeq, [
    ...(prelude?.entries ?? []),
    ...delivered,
  ]);
  // KD-1 (runtime-fixes design-steps.md): the step's debt and its session fields lie in history before the
  // call, with the messages marked delivered; an interrupt or a stop during the call then finds the question
  // written, and a step repeated after a restart gets no message again. The commit writes only the answer.
  const debt = await ctx.guardWithDelivery(async () => {
    await agent.history.append(ctx.taskId, await writeStepEntries());
    await agent.sessionRows.update(ctx.taskId, { ...basePatch, turns });
  });
  if (debt.outcome === 'fenced') {
    logStep(ctx, STEP_KIND, startedAt, 'continue', {
      fenced: true,
      deliveredMessages: ctx.messages.length,
    });
    return { outcome: 'continue' };
  }
  // The turn's tools with the scripts of the skills the step loaded (plugins design-skills.md, KD-4, KD-5): the
  // versions the step's list names, read once for the block and the scripts' tools, never kept.
  const step = await stepToolsOf(agent, ctx, turn, view);
  const skills = preloadBlock(ctx, definition.skills, step.skills.preloaded);
  // Memory is live data read beside the version on every step (design-memory.md KD-3); a failed read fails the step.
  const memory = await memoryBlock(agent, agent.caller, ctx.logger);
  // The two instructions are live data too (agent-guidance KD-4): a change reaches the next step.
  const instructions = await agent.instructionBlocks(ctx);
  // The date, zone and name of the turn, read for every call (turn-context KD-1); the send times follow its zone.
  // The marks of the root's last message, read once for the turn context and the offer. The delivered message is
  // written above, so the schedule mark read here is this turn's.
  const marks = await messageMarksOf(agent, ctx);
  const context = await readTurnContext(agent, ctx, marks.scheduleId);
  // The model gets what the step shows (deferred-tools KD-3) without what this turn could not call anyway
  // (`offeredTools`); a call is still matched against every tool of the step below.
  const shownTools = await offeredTools(agent, ctx, {
    tools: step.offered,
    marks,
  });
  // The tasks, files and descendants, read anew for every call and sent last, never written to the history
  // (context-compaction KD-6): at the end of the request a change does not reset the provider's cache.
  const state = await readStateMessage(agent, ctx);
  const result = await callUnlessAborted(ctx, () =>
    modelClient.call({
      ownerId: agentOwner(ctx),
      rootId: ctx.rootId,
      taskId: ctx.taskId,
      agentName: definition.name,
      model: session.model,
      reasoning: session.reasoning,
      instructions: withStepBlocks(definition.prompt, {
        ...instructions,
        skills,
        memory,
        turn: context.block,
      }),
      messages: [
        ...providerMessagesOf(view, shown, { timeZone: context.timeZone }),
        ...(state === null ? [] : [{ role: 'user' as const, content: state }]),
      ],
      tools: shownTools,
      streamsText: true,
      signal: ctx.signal,
      logger: ctx.logger,
      training: agent.caller.training,
      platformSpend: agent.caller.platformSpend,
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
    logStep(ctx, STEP_KIND, startedAt, 'fail', {
      reason: result.reason,
      provider: result.provider,
      statusCode: result.statusCode,
    });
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
    ...answerFields(shownTools, result),
    overflowCleared: session.overflowed,
  };
  const answerEntry: NewHistoryEntry = {
    kind: 'model_answer',
    content: {
      text: result.text,
      toolCalls: result.toolCalls.map((call) => ({
        callId: call.toolCallId,
        // A name the step's tools lack stays as the model wrote it: the tool step refuses it. A tool the step hid
        // is still among them, so a call of it keeps its server and meets its own rule.
        ...callTargetOf(step.tools, call.toolName),
        args: call.args,
      })),
      // The parts go back to the same model on the next calls (turn-context KD-3); an answer without them keeps none.
      ...(result.reasoning.length === 0
        ? {}
        : { reasoning: [...result.reasoning] }),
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
    await agent.sessionRows.update(ctx.taskId, patch);
  };
  // An answer that ends the root's turn calls the employee (live-feed KD-4); a subagent's answer does not.
  const writeTurnEnd = async (patch: SessionPatch): Promise<void> => {
    await writeAnswer([], patch);
    if (ctx.parentId === null) await agent.attention(ctx, 'answer');
  };

  if (result.toolCalls.length > 0) {
    logStep(ctx, STEP_KIND, startedAt, 'continue', {
      toolCalls: result.toolCalls.length,
      turns: counted,
      ...answered,
    });
    return {
      outcome: 'continue',
      commit: () => writeAnswer([], callPatch),
    };
  }

  const { ending, inFlight } = await agent.endOfTurn(ctx, {
    answerFields: (askedFields ?? []).map((field) => field.name),
    text: result.text,
    cutOff: result.cutOff,
    continues: prelude?.patch.closed === false,
  });

  switch (ending.kind) {
    case 'wait':
      logStep(ctx, STEP_KIND, startedAt, 'wait', {
        turns: counted,
        unfinishedChildren: inFlight.unfinished,
        pendingChildNotices: inFlight.pending,
        ...answered,
      });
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
      logStep(ctx, STEP_KIND, startedAt, 'continue', {
        notice: true,
        turns: counted,
        ...answered,
      });
      return {
        outcome: 'continue',
        commit: () =>
          writeAnswer(
            [{ kind: 'notice', content: noticeContent(ending) }],
            callPatch,
          ),
      };
    case 'complete':
      logStep(ctx, STEP_KIND, startedAt, 'complete', {
        turns: counted,
        ...answered,
      });
      return {
        outcome: 'complete',
        result: { report: ending.report, document: ending.document },
        commit: () => writeTurnEnd({ ...callPatch, turns: 0, closed: true }),
      };
  }
}

/** The line before the administrator's text (agent-guidance design-server.md, KD-3): no envelope, it is instructions. */
const ORGANISATION_HEADING =
  "Instructions from your organisation's administrator, for every agent:";
/** The line before the text of the employee the task runs for. */
const PERSONAL_HEADING = 'Instructions from the employee you work for:';

/** The two instruction blocks of a model step, each `null` when its text is empty (AC-03.2, AC-04.7). */
export interface InstructionBlocks {
  readonly organisation: string | null;
  readonly personal: string | null;
}

function block(heading: string, text: string): string | null {
  return text === '' ? null : `${heading}\n${text}`;
}

/**
 * The organisation's and the task owner's instructions (KD-4), read before every model call and never kept
 * (ADR-0023): the key `organisation_instructions` and the owner's `instructions` — the employee the run is for,
 * not the version's author (AC-04.2). The log carries lengths only.
 */
export async function readInstructionBlocks(
  agent: {
    readonly settingsRows: Pick<SettingsRepository, 'read'>;
    readonly userRows: Pick<IdentityUsersRepository, 'instructions'>;
  },
  ctx: StepContext,
): Promise<InstructionBlocks> {
  const ownerId = agentOwner(ctx);
  const row = await agent.settingsRows.read('organisation_instructions');
  const organisation = parseSettingsValue(
    'organisation_instructions',
    row.value,
  ).text;
  const personal = await agent.userRows.instructions(ownerId);
  if (personal === undefined)
    throw new Error(`Agent task ${ctx.taskId} has an unknown owner ${ownerId}`);
  ctx.logger.info('instruction blocks read', {
    agentId: ctx.taskId,
    rootId: ctx.rootId,
    ownerId,
    stepNo: ctx.stepNo,
    organisationChars: organisation.length,
    personalChars: personal.length,
  });
  return {
    organisation: block(ORGANISATION_HEADING, organisation),
    personal: block(PERSONAL_HEADING, personal),
  };
}
