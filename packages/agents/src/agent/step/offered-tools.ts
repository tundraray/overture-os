import {
  AGENTS_TOOL_CONFIRMATION,
  choosesTrainer,
  inPlanMode,
  PROPOSE_STEPS_TOOL,
  START_TRAINER_TOOL,
} from '@overture-os/contracts';
import type { StepContext } from '@overture-os/runtime';

import { awaitsTrainer } from '../../training/start-trainer';
import type { NewHistoryEntry } from '../../session/history';
import type { AgentToolDefinition } from '../../model/mastra-turn';
import type { Attendance, ToolCaller } from '../../tools/tool';
import { procedureReadTool } from '../../tools/procedure-read-only';
import {
  isMcp,
  type SessionTool,
  toolDefinitionOf,
} from '../../tools/tool-registry';
import type { BaseAgent } from '../base-agent';
import {
  answeredByTheUser,
  type OfferFacts,
  toolOffer,
} from '../rules/call-rule';

/** The marks of the root's last message as a step reads them (message-mark.md). */
export interface MessageMarks {
  /** The schedule that sent the message (chat-scheduling KD-4); `null` — the user wrote it. Binds the whole tree. */
  readonly scheduleId: string | null;
  /**
   * The step is the root's own, the message is in plan mode and no order of steps was approved after it
   * (turn-context KD-4, Invariant 1). A subagent's step never is (AC-03.7).
   */
  readonly planMode: boolean;
  /** The step is the root's own, and the message asks for the trainer none was started for yet (`awaitsTrainer`). */
  readonly awaitsTrainer: boolean;
}

/**
 * The marks of the root's last message, straight from the table in one read, and the approval plan mode waits for,
 * read from the table too: compaction may have hidden the loaded part of the history. A message among `delivered`, the
 * entries the root's step has not written yet, is the last one, and nothing was approved or started after it.
 */
export async function messageMarksOf(
  agent: Pick<BaseAgent, 'history' | 'messageRows'>,
  ctx: Pick<StepContext, 'taskId' | 'rootId'>,
  delivered: readonly NewHistoryEntry[],
): Promise<MessageMarks> {
  const isRoot = ctx.taskId === ctx.rootId;
  const unwritten = isRoot
    ? delivered.findLast((entry) => entry.kind === 'user_message')
    : undefined;
  if (unwritten !== undefined) {
    const { schedule, tools } = unwritten.content;
    return {
      scheduleId: schedule?.scheduleId ?? null,
      planMode: inPlanMode(tools),
      awaitsTrainer: choosesTrainer(tools),
    };
  }
  const last = await agent.history.lastMessage(ctx.rootId);
  const scheduleId = last?.content.schedule?.scheduleId ?? null;
  if (last === undefined || !isRoot)
    return { scheduleId, planMode: false, awaitsTrainer: false };
  return {
    scheduleId,
    planMode:
      inPlanMode(last.content.tools) &&
      !(await agent.messageRows.succeededSinceLastMessage(
        ctx.rootId,
        PROPOSE_STEPS_TOOL,
      )),
    awaitsTrainer: await awaitsTrainer(agent.messageRows, ctx.rootId, last),
  };
}

/**
 * Who answers the step's cards (`Attendance`): nobody when the agent's own caller says so (a training, a nightly
 * review), whatever the mark; otherwise a schedule's run at the level read by the mark's id and the owner (`read`
 * for a deleted or another's schedule, chat-scheduling KD-3), or the user when the message carries no mark.
 */
export async function attendanceOf(
  agent: Pick<BaseAgent, 'promptBlocks' | 'caller'>,
  scheduleId: string | null,
): Promise<Attendance> {
  const { caller } = agent;
  if (caller.attendance.kind === 'nobody') return caller.attendance;
  if (scheduleId === null) return { kind: 'user' };
  return {
    kind: 'schedule',
    scheduleId,
    access: await agent.promptBlocks.scheduleAccess(scheduleId, caller.ownerId),
  };
}

/**
 * What `toolOffer` reads of a tool — the same facts its calls are ruled by (`ToolRunner.needsConfirmation` and
 * `confirmationRequest`, `planRefusal`): a changing MCP tool asks `agents.tool_confirmation` on every call, a
 * registered tool the card of its `confirmation`. Only a tool that says how it reads without its card (`withoutCard`)
 * has its card by arguments: its calls without the card only read (tracker-chat design-extras.md KD-2).
 */
export function toolFactsOf(
  tool: SessionTool,
): Pick<
  OfferFacts,
  | 'cardKind'
  | 'cardByArgs'
  | 'attendedOnly'
  | 'readOnly'
  | 'proposesSteps'
  | 'startsTrainer'
> {
  if (isMcp(tool)) {
    return {
      cardKind: tool.mcp.readOnly ? null : AGENTS_TOOL_CONFIRMATION,
      cardByArgs: false,
      attendedOnly: false,
      readOnly: tool.mcp.readOnly,
      proposesSteps: false,
      startsTrainer: false,
    };
  }
  const { confirmation, attendedOnly, readOnly, name } = tool.tool;
  return {
    cardKind: confirmation?.kind ?? null,
    cardByArgs: confirmation?.withoutCard !== undefined,
    attendedOnly: attendedOnly === true,
    readOnly: readOnly === true,
    proposesSteps: name === PROPOSE_STEPS_TOOL,
    startsTrainer: name === START_TRAINER_TOOL,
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

/** The tool as it reads without its card (`ToolConfirmation.withoutCard`); a tool that says nothing of it stays whole. */
function withoutCard(tool: SessionTool): SessionTool {
  if (isMcp(tool)) return tool;
  const reading = tool.tool.confirmation?.withoutCard;
  if (reading === undefined) return tool;
  return {
    ...tool,
    description: reading.description,
    inputSchema: reading.argsSchema ?? tool.inputSchema,
  };
}

/**
 * What a model call or a compaction call is offered: what the step shows (`StepTools.offered`) without what could not be
 * called now anyway (`toolOffer`) — by the marks of the root's last message the step read once (`messageMarksOf`) and
 * who answers the step's cards (`attendanceOf`). A hidden tool stays in the step's tools,
 * so a call of it is still refused by its own rule.
 */
export async function offeredTools(
  agent: Pick<BaseAgent, 'promptBlocks' | 'caller'>,
  ctx: StepContext,
  { tools, marks }: { tools: readonly SessionTool[]; marks: MessageMarks },
): Promise<AgentToolDefinition[]> {
  const { planMode, awaitsTrainer } = marks;
  const attendance = await attendanceOf(agent, marks.scheduleId);

  const hidden: { tool: string; reason: string }[] = [];
  const narrowed: string[] = [];
  const shown = tools.flatMap((tool): SessionTool[] => {
    const offer = toolOffer({
      ...toolFactsOf(tool),
      planMode,
      awaitsTrainer,
      attendance,
    });
    if (offer.kind === 'hidden') {
      hidden.push({ tool: tool.name, reason: offer.reason });
      return [];
    }
    if (offer.kind === 'offered') return [tool];
    const reading = withoutCard(tool);
    if (reading !== tool) narrowed.push(tool.name);
    return [reading];
  });
  if (hidden.length > 0 || narrowed.length > 0) {
    ctx.logger.debug('tools not offered to the model', {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId: ctx.ownerId,
      stepNo: ctx.stepNo,
      attendance,
      planMode,
      hidden,
      withoutCard: narrowed,
    });
  }
  return shown.map(toolDefinitionOf);
}
