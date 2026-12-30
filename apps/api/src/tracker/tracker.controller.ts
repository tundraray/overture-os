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
  TrackerCommentBodySchema,
  TrackerDelegationBodySchema,
  TrackerTaskCreateBodySchema,
  TrackerTaskListQuerySchema,
  TrackerTaskPatchBodySchema,
  type TrackerCommentBody,
  type TrackerDelegationBody,
  type TrackerDelegationResponse,
  type TrackerTaskCreateBody,
  type TrackerTaskListQuery,
  type TrackerTaskListResponse,
  type TrackerTaskPatchBody,
  type TrackerTaskView,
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

/**
 * What a route logs of a task: ids, the status and counts, never a title, a description, a comment or a label (NFR-03,
 * tracker-extras NFR-03).
 */
const taskOutcome = (view: TrackerTaskView) => ({
  taskId: view.id,
  parentId: view.parent?.id ?? null,
  status: view.status,
  conversations: view.conversations.length,
});

/**
 * The tracker routes (task-tracker design-server.md, Contract Definitions), under `SessionGuard`: the
 * owner is the session's, another user's task answers 404 `TRACKER_TASK_NOT_FOUND` as a missing one. Every
 * route is logged once with its ids, the lengths of its texts, its outcome and duration.
 */
@Controller('tracker/tasks')
export class TrackerController {
  constructor(private readonly tracker: TrackerService) {}

  @RouteRequest((_body, query) =>
    validFields(
      TrackerTaskListQuerySchema,
      query,
      ({ status, sort, label }) => ({
        status,
        sort,
        byLabel: label !== undefined,
      }),
    ),
  )
  @RouteOutcome((list: TrackerTaskListResponse) => ({
    count: list.tasks.length,
  }))
  @Get()
  list(
    @Query(new ZodValidationPipe(TrackerTaskListQuerySchema))
    query: TrackerTaskListQuery,
    @Req() req: AuthedRequest,
  ): Promise<TrackerTaskListResponse> {
    const ownerId = req.user.id;
    return this.tracker.list(ownerId, query);
  }

  @RouteRequest((body) =>
    validFields(
      TrackerTaskCreateBodySchema,
      body,
      ({ title, description }) => ({
        titleLength: title.length,
        descriptionLength: description.length,
      }),
    ),
  )
  // The record's `parentId` is the view's.
  @RouteOutcome(taskOutcome)
  @Post()
  @HttpCode(201)
  create(
    @Body(new ZodValidationPipe(TrackerTaskCreateBodySchema))
    body: TrackerTaskCreateBody,
    @Req() req: AuthedRequest,
  ): Promise<TrackerTaskView> {
    const ownerId = req.user.id;
    return this.tracker.create(ownerId, body);
  }

  @RouteOutcome(taskOutcome)
  @Get(':taskId')
  get(
    @Param('taskId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<TrackerTaskView> {
    const ownerId = req.user.id;
    return this.tracker.get(id, ownerId);
  }

  @RouteRequest((body) =>
    validFields(TrackerTaskPatchBodySchema, body, (patch) => ({
      changed: Object.keys(patch),
      titleLength: patch.title?.length,
      descriptionLength: patch.description?.length,
      labelCount: patch.labels?.length,
      newStatus: patch.status,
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
    const ownerId = req.user.id;
    return this.tracker.update(id, ownerId, body);
  }

  /** Answers 204 without a body; the number of deleted subtasks goes only to the record. */
  @RouteOutcome((subtasks: number) => ({ subtasks }))
  @Delete(':taskId')
  @HttpCode(204)
  delete(
    @Param('taskId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<number> {
    const ownerId = req.user.id;
    return this.tracker.delete(id, ownerId);
  }

  @RouteRequest((body) =>
    validFields(TrackerCommentBodySchema, body, ({ text, forward }) => ({
      textLength: text.length,
      forward,
    })),
  )
  @RouteOutcome((view: TrackerTaskView) => ({
    ...taskOutcome(view),
    forwardTo: view.forwardTo?.conversationId ?? null,
  }))
  @PackageErrors()
  @Post(':taskId/comments')
  @HttpCode(201)
  comment(
    @Param('taskId') id: string,
    @Body(new ZodValidationPipe(TrackerCommentBodySchema))
    body: TrackerCommentBody,
    @Req() req: AuthedRequest,
  ): Promise<TrackerTaskView> {
    const ownerId = req.user.id;
    return this.tracker.comment(id, ownerId, body, req.user.installationId);
  }

  @RouteRequest((body) =>
    validFields(
      TrackerDelegationBodySchema,
      body,
      ({ agentId, note, language }) => ({
        agentId,
        noteLength: note?.length,
        language,
      }),
    ),
  )
  @RouteOutcome((delegation: TrackerDelegationResponse) => ({
    ...taskOutcome(delegation.task),
    conversationId: delegation.conversationId,
  }))
  @PackageErrors()
  @Post(':taskId/delegations')
  @HttpCode(201)
  delegate(
    @Param('taskId') id: string,
    @Body(new ZodValidationPipe(TrackerDelegationBodySchema))
    body: TrackerDelegationBody,
    @Req() req: AuthedRequest,
  ): Promise<TrackerDelegationResponse> {
    const ownerId = req.user.id;
    return this.tracker.delegate(id, ownerId, body, req.user.installationId);
  }
}
