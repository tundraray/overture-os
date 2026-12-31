import {
  AGENTS_TOOL_CONFIRMATION,
  choosesTrainer,
  inPlanMode,
  PROPOSE_STEPS_TOOL,
  TrackerAccessSchema,
  type ModelCallPurpose,
} from '@overture-os/contracts';
import type { StepContext } from '@overture-os/runtime';

import type { NewHistoryEntry, UserMessageEntry } from '../../session/history';
import { procedureReadTool } from '../../tools/procedure-read-only';
import type { Attendance, ToolCaller, TurnWork } from '../../tools/tool';
import { isMcp, type SessionTool } from '../../tools/tool-registry';
import { awaitsTrainer } from '../../training/start-trainer';
import type { BaseAgent } from '../base-agent';
import { answeredByTheUser, type ToolFacts } from '../rules/call-rule';

import { tasksOfTurn } from './turn-tasks';

/** The marks of the root's last message as its own step reads them; a subagent's step has none. */
export interface MessageMarks {
  /** The message is in plan mode and no order of steps proposed after it was approved. */
  readonly planMode: boolean;
  /** The message asks for the trainer none was started for yet (`awaitsTrainer`). */
  readonly awaitsTrainer: boolean;
  /** The message itself, when it is already in the history. */
  readonly written: UserMessageEntry | null;
}

const NO_MARKS: MessageMarks = {
  planMode: false,
  awaitsTrainer: false,
  written: null,
};

/**
 * The marks of the root's last message, straight from the table in one read, and the approval plan mode waits for,
 * read from the table too: compaction may have hidden the loaded part of the history. A message among `delivered`, the
 * entries the root's step has not written yet, is the last one, and nothing was proposed or started after it.
 */
export async function messageMarksOf(
  agent: Pick<BaseAgent, 'history' | 'messageRows'>,
  ctx: Pick<StepContext, 'taskId' | 'rootId'>,
  delivered: readonly NewHistoryEntry[],
): Promise<MessageMarks> {
  if (ctx.taskId !== ctx.rootId) return NO_MARKS;
  const unwritten = delivered.findLast(
    (entry) => entry.kind === 'user_message',
  );
  if (unwritten !== undefined) {
    const { tools } = unwritten.content;
    return {
      planMode: inPlanMode(tools),
      awaitsTrainer: choosesTrainer(tools),
      written: null,
    };
  }
  const last = await agent.history.lastMessage(ctx.rootId);
  if (last === undefined) return NO_MARKS;
  return {
    planMode:
      inPlanMode(last.content.tools) &&
      !(await agent.messageRows.succeededSinceLastMessage(
        ctx.rootId,
        PROPOSE_STEPS_TOOL,
      )),
    awaitsTrainer: await awaitsTrainer(agent.messageRows, ctx.rootId, last),
    written: last,
  };
}

/**
 * Who answers the step's cards and the tracker tasks its turn works for (`tasksOfTurn`). Nobody answers when the agent's
 * own caller says so (a training, a nightly review); in a turn a task opened at its time that task does, at the level
 * read now by its id and the owner, `read` when the turn is a run of another one too; the user otherwise.
 */
export async function turnWorkOf(
  agent: Pick<
    BaseAgent,
    'promptBlocks' | 'caller' | 'history' | 'tasks' | 'input'
  >,
  ctx: Pick<StepContext, 'taskId' | 'rootId' | 'ownerId'>,
  delivered: readonly NewHistoryEntry[],
): Promise<TurnWork> {
  const { caller } = agent;
  const { attendance, trackerTaskIds } = caller;
  if (attendance.kind === 'nobody') return { attendance, trackerTaskIds };
  const { granting, workingFor } = await tasksOfTurn(agent, ctx, delivered);
  const [trackerTaskId, ...others] = granting;
  if (trackerTaskId === undefined)
    return { attendance: { kind: 'user' }, trackerTaskIds: workingFor };
  return {
    trackerTaskIds: workingFor,
    attendance: {
      kind: 'tracker_task',
      trackerTaskId,
      ...(others.length > 0
        ? { access: TrackerAccessSchema.enum.read, mixedWith: others }
        : {
            access: await agent.promptBlocks.taskAccess(
              trackerTaskId,
              caller.ownerId,
            ),
          }),
    },
  };
}

/** What the call of a step is spent on: a task's run at its time counts as the task's at either access level. */
export function callPurposeOf(
  step: 'model' | 'compaction',
  attendance: Attendance,
): ModelCallPurpose {
  if (step === 'compaction') return 'compaction';
  return attendance.kind === 'tracker_task' ? 'task_run' : 'turn';
}

/**
 * What the rules of a call read of its tool: a changing MCP tool asks `agents.tool_confirmation` on every call, a
 * registered tool the card of its `confirmation`. Only a tool that says how it reads without its card (`withoutCard`)
 * has its card by arguments: its calls without the card only read.
 */
export function toolFactsOf(tool: SessionTool): ToolFacts {
  if (isMcp(tool)) {
    return {
      cardKind: tool.mcp.readOnly ? null : AGENTS_TOOL_CONFIRMATION,
      cardByArgs: false,
      readOnly: tool.mcp.readOnly,
      proposesSteps: false,
    };
  }
  const { confirmation, readOnly, name } = tool.tool;
  return {
    cardKind: confirmation?.kind ?? null,
    cardByArgs: confirmation?.withoutCard !== undefined,
    readOnly: readOnly === true,
    proposesSteps: name === PROPOSE_STEPS_TOOL,
  };
}

/**
 * The candidates: the step's tools without those this agent can never call, so the model is never told of them. A
 * read-only procedure operation has only what reads, `run_code` in its reading form (`procedureReadTool`); an agent
 * nobody ever attends has no card only the user answers. Both hold for the agent's whole life. The set a call runs from
 * is not narrowed: `checkCall` answers a call of a left out tool with its own reason.
 */
export function candidateTools(
  tools: readonly SessionTool[],
  caller: Pick<ToolCaller, 'procedureReadOnly' | 'attendance'>,
): SessionTool[] {
  const nobodyAttends = caller.attendance.kind === 'nobody';
  return tools.flatMap((listed): SessionTool[] => {
    const tool = procedureReadTool(listed, caller);
    if (tool === null) return [];
    return nobodyAttends && answeredByTheUser(toolFactsOf(tool).cardKind)
      ? []
      : [tool];
  });
}
