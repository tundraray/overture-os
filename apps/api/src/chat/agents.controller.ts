import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  AgentListQuerySchema,
  HistoryQuerySchema,
  McpAppRequestSchema,
  SendMessageRequestSchema,
  type AgentListPage,
  type AgentListQuery,
  type AgentPageView,
  type AwaitingCount,
  type DeepAgentRunView,
  type HistoryQuery,
  type InheritedHistory,
  type InterruptResponse,
  type McpAppRequest,
  type McpAppResponse,
  type RestartResponse,
  type AgentTasksView,
  type SendMessageRequest,
  type SendMessageResponse,
  type StopResponse,
} from '@overture-os/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';
import { AgentControlService } from './agent-control.service';
import {
  RouteOutcome,
  RouteRequest,
  PackageErrors,
  validFields,
} from '../common/route-logging.interceptor';

/**
 * The agent routes (design-chat.md, Contract Definitions). A malformed, missing or foreign `agentId`, and
 * the id of a conversation's root, answer the same 404 `AGENT_NOT_FOUND`; every command is logged once
 * with its route, ids, outcome and duration. `awaiting` is declared before the `:agentId` routes.
 */
@PackageErrors('AGENT_NOT_FOUND')
@Controller('agents')
export class AgentsController {
  constructor(private readonly control: AgentControlService) {}

  @RouteOutcome((page: AgentListPage) => ({ count: page.agents.length }))
  @Get()
  list(
    @Query(new ZodValidationPipe(AgentListQuerySchema)) query: AgentListQuery,
    @Req() req: AuthedRequest,
  ): Promise<AgentListPage> {
    const ownerId = req.user.id;
    return this.control.page(ownerId, query.cursor);
  }

  @RouteOutcome((awaiting: AwaitingCount) => ({ count: awaiting.count }))
  @Get('awaiting')
  awaiting(@Req() req: AuthedRequest): Promise<AwaitingCount> {
    const ownerId = req.user.id;
    return this.control.awaiting(ownerId);
  }

  @RouteOutcome((page: AgentPageView) => ({
    agentStatus: page.agent.status,
    entries: page.entries.length,
    hasOlder: page.hasOlder,
  }))
  @Get(':agentId/history')
  history(
    @Param('agentId') agentId: string,
    @Query(new ZodValidationPipe(HistoryQuerySchema)) query: HistoryQuery,
    @Req() req: AuthedRequest,
  ): Promise<AgentPageView> {
    const ownerId = req.user.id;
    return this.control.history(agentId, ownerId, query);
  }

  @RouteOutcome((page: InheritedHistory) => ({ entries: page.entries.length }))
  @Get(':agentId/inherited')
  inherited(
    @Param('agentId') agentId: string,
    @Query(new ZodValidationPipe(HistoryQuerySchema)) query: HistoryQuery,
    @Req() req: AuthedRequest,
  ): Promise<InheritedHistory> {
    const ownerId = req.user.id;
    // The inherited part reads from its start without a number.
    return this.control.inherited(agentId, ownerId, query.afterSeq ?? 0);
  }

  @RouteOutcome((run: DeepAgentRunView) => ({
    recordId: run.origin.recordId,
    steps: run.steps.length,
    limitRefusals: run.limitRefusals.length,
  }))
  @Get(':agentId/run')
  deepAgentRun(
    @Param('agentId') agentId: string,
    @Req() req: AuthedRequest,
  ): Promise<DeepAgentRunView> {
    const ownerId = req.user.id;
    return this.control.run(agentId, ownerId);
  }

  @RouteOutcome((list: AgentTasksView) => ({ tasks: list.tasks.length }))
  @Get(':agentId/tasks')
  tasks(
    @Param('agentId') agentId: string,
    @Req() req: AuthedRequest,
  ): Promise<AgentTasksView> {
    const ownerId = req.user.id;
    return this.control.tasks(agentId, ownerId);
  }

  @RouteOutcome((sent: SendMessageResponse) => ({ messageId: sent.messageId }))
  @Post(':agentId/messages')
  @HttpCode(202)
  send(
    @Param('agentId') agentId: string,
    @Body(new ZodValidationPipe(SendMessageRequestSchema))
    body: SendMessageRequest,
    @Req() req: AuthedRequest,
  ): Promise<SendMessageResponse> {
    const ownerId = req.user.id;
    return this.control.send(agentId, ownerId, body);
  }

  /** A widget's request of an MCP App in the agent's conversation (chat-forms KD-5, KD-6). */
  @RouteRequest((body) =>
    validFields(McpAppRequestSchema, body, (request) => ({
      method: request.method,
      server:
        request.method === 'resources/list' ? null : request.params.serverId,
    })),
  )
  @Post(':agentId/mcp-apps')
  @HttpCode(200)
  mcpApp(
    @Param('agentId') agentId: string,
    @Body(new ZodValidationPipe(McpAppRequestSchema)) body: McpAppRequest,
    @Req() req: AuthedRequest,
  ): Promise<McpAppResponse> {
    const ownerId = req.user.id;
    return this.control.mcpApp(agentId, ownerId, body);
  }

  @RouteOutcome((answer: InterruptResponse) => ({
    interruptOutcome: answer.outcome,
  }))
  @Post(':agentId/interrupt')
  @HttpCode(200)
  interrupt(
    @Param('agentId') agentId: string,
    @Req() req: AuthedRequest,
  ): Promise<InterruptResponse> {
    const ownerId = req.user.id;
    return this.control.interrupt(agentId, ownerId);
  }

  /** Stops an agent with its tree, or a background script by the id a view's `scripts` gives. */
  @RouteOutcome((answer: StopResponse) => ({ stopped: answer.stopped.length }))
  @Post(':agentId/stop')
  @HttpCode(200)
  stop(
    @Param('agentId') agentId: string,
    @Req() req: AuthedRequest,
  ): Promise<StopResponse> {
    const ownerId = req.user.id;
    return this.control.stop(agentId, ownerId);
  }

  @RouteOutcome((answer: RestartResponse) => ({ restartedAs: answer.agentId }))
  @Post(':agentId/restart')
  @HttpCode(201)
  restart(
    @Param('agentId') agentId: string,
    @Req() req: AuthedRequest,
  ): Promise<RestartResponse> {
    const ownerId = req.user.id;
    return this.control.restart(agentId, ownerId);
  }
}
