import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';

import {
  TrackerRunsQuerySchema,
  TrackerTaskCreateBodySchema,
  TrackerTaskListQuerySchema,
  TrackerTaskPatchBodySchema,
  TrackerWhenSchema,
  type TrackerNextRunResponse,
  type TrackerRunsPage,
  type TrackerRunsQuery,
  type TrackerTaskCreateBody,
  type TrackerTaskListQuery,
  type TrackerTaskListResponse,
  type TrackerTaskPatchBody,
  type TrackerTaskView,
  type TrackerWhen,
} from '@overture-os/contracts';

import {
  PackageErrors,
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';

import { TrackerService } from './tracker.service';

/** What a route logs of a task: ids, its state and its time, never the title, the instruction or an answer. */
const taskOutcome = (view: TrackerTaskView) => ({
  taskId: view.id,
  state: view.state,
  paused: view.paused,
  nextRunAt: view.nextRunAt,
  agentId: view.agent?.id ?? null,
  conversationId: view.conversation?.id ?? null,
  access: view.access,
});

/**
 * The routes of a user's tasks: the owner is the session's, another user's task answers 404 `TRACKER_TASK_NOT_FOUND`
 * as a missing one.
 */
@Controller('tracker/tasks')
export class TrackerController {
  constructor(private readonly tracker: TrackerService) {}

  @RouteRequest((_body, query) =>
    validFields(TrackerTaskListQuerySchema, query, ({ state, q }) => ({
      state,
      queryLength: q?.length,
    })),
  )
  @RouteOutcome((tasks: TrackerTaskListResponse) => ({ count: tasks.length }))
  @Get()
  list(
    @Query(new ZodValidationPipe(TrackerTaskListQuerySchema))
    query: TrackerTaskListQuery,
    @Req() req: AuthedRequest,
  ): Promise<TrackerTaskListResponse> {
    return this.tracker.list(req.user.id, query);
  }

  @RouteRequest((body) =>
    validFields(TrackerTaskCreateBodySchema, body, (task) => ({
      agentId: task.agentId,
      instructionLength: task.instruction.length,
      rule: task.when?.rule.kind ?? null,
    })),
  )
  @RouteOutcome(taskOutcome)
  @PackageErrors()
  @Post()
  @HttpCode(201)
  create(
    @Body(new ZodValidationPipe(TrackerTaskCreateBodySchema))
    body: TrackerTaskCreateBody,
    @Req() req: AuthedRequest,
  ): Promise<TrackerTaskView> {
    return this.tracker.create(req.user.id, body, req.user.installationId);
  }

  @Post('next-run')
  @HttpCode(200)
  nextRun(
    @Body(new ZodValidationPipe(TrackerWhenSchema)) when: TrackerWhen,
  ): TrackerNextRunResponse {
    return this.tracker.nextRun(when);
  }

  @RouteOutcome(taskOutcome)
  @Get(':taskId')
  get(
    @Param('taskId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<TrackerTaskView> {
    return this.tracker.get(id, req.user.id);
  }

  @RouteRequest((body) =>
    validFields(TrackerTaskPatchBodySchema, body, (patch) => ({
      changed: Object.keys(patch),
    })),
  )
  @RouteOutcome(taskOutcome)
  @Patch(':taskId')
  update(
    @Param('taskId') id: string,
    @Body(new ZodValidationPipe(TrackerTaskPatchBodySchema))
    body: TrackerTaskPatchBody,
    @Req() req: AuthedRequest,
  ): Promise<TrackerTaskView> {
    return this.tracker.update(id, req.user.id, body, 'form');
  }

  @Delete(':taskId')
  @HttpCode(204)
  delete(
    @Param('taskId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.tracker.delete(id, req.user.id);
  }

  @RouteOutcome((page: TrackerRunsPage) => ({ count: page.runs.length }))
  @Get(':taskId/runs')
  runs(
    @Param('taskId') id: string,
    @Query(new ZodValidationPipe(TrackerRunsQuerySchema))
    { cursor }: TrackerRunsQuery,
    @Req() req: AuthedRequest,
  ): Promise<TrackerRunsPage> {
    return this.tracker.runs(id, req.user.id, cursor);
  }
}
