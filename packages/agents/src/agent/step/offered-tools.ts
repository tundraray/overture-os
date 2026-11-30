import {
  AGENTS_TOOL_CONFIRMATION,
  type ScheduleAccess,
  ScheduleAccessSchema,
} from '@overture-os/contracts';
import type { StepContext } from '@overture-os/runtime';

import { isMcp, type SessionTool } from '../../tools/tool-registry';
import type { BaseAgent } from '../base-agent';
import { type OfferFacts, toolOffer } from '../rules/call-rule';

/**
 * The schedule mark of the root's last message, straight from the table (chat-scheduling KD-4); `null` — the
 * employee wrote it.
 */
export async function scheduleMarkOf(
  agent: Pick<BaseAgent, 'history'>,
  rootId: string,
): Promise<string | null> {
  return (
    (await agent.history.lastMessage(rootId))?.content.schedule?.scheduleId ??
    null
  );
}

/**
 * The access level of a schedule, read by its id and the owner; a deleted or another's schedule reads as none:
 * `read` (chat-scheduling KD-3).
 */
export async function scheduleAccessOf(
  agent: Pick<BaseAgent, 'scheduleRows'>,
  scheduleId: string,
  ownerId: string,
): Promise<ScheduleAccess> {
  const schedule = await agent.scheduleRows.findOwned(scheduleId, ownerId);
  return schedule === undefined
    ? ScheduleAccessSchema.enum.read
    : ScheduleAccessSchema.parse(schedule.schedule.access);
}

/**
 * What `toolOffer` reads of a tool — the same facts its calls are ruled by (`ToolRunner.needsConfirmation` and
 * `confirmationRequest`): a changing MCP tool asks `agents.tool_confirmation` on every call, a registered tool
 * the card of its `confirmation`.
 */
function offerFactsOf(
  tool: SessionTool,
): Pick<OfferFacts, 'cardKind' | 'cardByArgs' | 'attendedOnly'> {
  if (isMcp(tool)) {
    return {
      cardKind: tool.mcp.readOnly ? null : AGENTS_TOOL_CONFIRMATION,
      cardByArgs: false,
      attendedOnly: false,
    };
  }
  const { confirmation, attendedOnly } = tool.tool;
  return {
    cardKind: confirmation?.kind ?? null,
    cardByArgs: confirmation?.required !== undefined,
    attendedOnly: attendedOnly === true,
  };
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
 * What a model call or a compaction call is offered: the step's tools (`stepToolsOf`) without what could not be
 * called now anyway (`toolOffer`) — the schedule mark and its access level are read once here, the training mark is
 * the caller's. A hidden tool stays in the step's tools, so a call of it is still refused by its own rule.
 */
export async function offeredTools(
  agent: Pick<BaseAgent, 'history' | 'scheduleRows' | 'caller'>,
  ctx: StepContext,
  tools: readonly SessionTool[],
): Promise<SessionTool[]> {
  const { caller } = agent;
  const scheduleId = await scheduleMarkOf(agent, caller.rootId);
  const scheduleAccess =
    scheduleId === null
      ? null
      : await scheduleAccessOf(agent, scheduleId, caller.ownerId);

  const hidden: { tool: string; reason: string }[] = [];
  const narrowed: string[] = [];
  const shown = tools.flatMap((tool): SessionTool[] => {
    const offer = toolOffer({
      ...offerFactsOf(tool),
      scheduleAccess,
      training: caller.training,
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
      scheduleId,
      scheduleAccess,
      training: caller.training,
      hidden,
      withoutCard: narrowed,
    });
  }
  return shown;
}
