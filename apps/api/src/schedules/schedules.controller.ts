import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';

import {
  ScheduleBodySchema,
  ScheduleNextRunRequestSchema,
  ScheduleRunsQuerySchema,
  type ScheduleBody,
  type ScheduleListResponse,
  type ScheduleNextRunRequest,
  type ScheduleNextRunResponse,
  type ScheduleRunsPage,
  type ScheduleRunsQuery,
  type ScheduleRunView,
  type ScheduleView,
} from '@overture-os/contracts';

import {
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';

import { SchedulesService } from './schedules.service';

/** What a route logs of a schedule: ids and the state, never the instruction (Security Considerations). */
const scheduleOutcome = (view: ScheduleView) => ({
  scheduleId: view.id,
  state: view.state,
  target: view.target,
});

/**
 * The schedule routes (design-schedules.md, Contract Definitions), under `SessionGuard`: the owner is
 * the session's, another user's schedule answers 404 `SCHEDULE_NOT_FOUND` as a missing one. Every route is
 * logged once with its ids, outcome and duration.
 */
@Controller('schedules')
export class SchedulesController {
  constructor(private readonly schedules: SchedulesService) {}

  @RouteOutcome((list: ScheduleListResponse) => ({
    count: list.schedules.length,
  }))
  @Get()
  list(@Req() req: AuthedRequest): Promise<ScheduleListResponse> {
    const ownerId = req.user.id;
    return this.schedules.list(ownerId);
  }

  @RouteRequest((body) =>
    validFields(
      ScheduleBodySchema,
      body,
      ({ agentId, conversationId, rule, instruction, access }) => ({
        agentId,
        conversationId,
        ruleKind: rule.kind,
        instructionLength: instruction.length,
        access,
      }),
    ),
  )
  @RouteOutcome(scheduleOutcome)
  @Post()
  @HttpCode(201)
  create(
    @Body(new ZodValidationPipe(ScheduleBodySchema)) body: ScheduleBody,
    @Req() req: AuthedRequest,
  ): Promise<ScheduleView> {
    const ownerId = req.user.id;
    return this.schedules.create(ownerId, body, 'form');
  }

  /** Declared before `:scheduleId` routes: `next-run` is not an id. */
  @RouteRequest((body) =>
    validFields(ScheduleNextRunRequestSchema, body, (request) => ({
      ruleKind: request.rule.kind,
    })),
  )
  @RouteOutcome((next: ScheduleNextRunResponse) => ({
    nextRunAt: next.nextRunAt,
  }))
  @Post('next-run')
  @HttpCode(200)
  nextRun(
    @Body(new ZodValidationPipe(ScheduleNextRunRequestSchema))
    body: ScheduleNextRunRequest,
  ): Promise<ScheduleNextRunResponse> {
    return Promise.resolve(this.schedules.nextRun(body));
  }

  @RouteOutcome(scheduleOutcome)
  @Get(':scheduleId')
  get(
    @Param('scheduleId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<ScheduleView> {
    const ownerId = req.user.id;
    return this.schedules.get(id, ownerId);
  }

  @RouteRequest((body) =>
    validFields(
      ScheduleBodySchema,
      body,
      ({ agentId, rule, instruction, access }) => ({
        agentId,
        ruleKind: rule.kind,
        instructionLength: instruction.length,
        access,
      }),
    ),
  )
  @RouteOutcome(scheduleOutcome)
  @Put(':scheduleId')
  update(
    @Param('scheduleId') id: string,
    @Body(new ZodValidationPipe(ScheduleBodySchema)) body: ScheduleBody,
    @Req() req: AuthedRequest,
  ): Promise<ScheduleView> {
    const ownerId = req.user.id;
    return this.schedules.update(id, ownerId, body, 'form');
  }

  @RouteOutcome(scheduleOutcome)
  @Post(':scheduleId/pause')
  @HttpCode(200)
  pause(
    @Param('scheduleId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<ScheduleView> {
    const ownerId = req.user.id;
    return this.schedules.pause(id, ownerId);
  }

  @RouteOutcome(scheduleOutcome)
  @Post(':scheduleId/resume')
  @HttpCode(200)
  resume(
    @Param('scheduleId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<ScheduleView> {
    const ownerId = req.user.id;
    return this.schedules.resume(id, ownerId);
  }

  @RouteOutcome((run: ScheduleRunView) => ({
    runId: run.id,
    conversationId: run.conversationId,
    refusal: run.refusal,
  }))
  @Post(':scheduleId/run')
  @HttpCode(200)
  runNow(
    @Param('scheduleId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<ScheduleRunView> {
    const ownerId = req.user.id;
    return this.schedules.runNow(id, ownerId);
  }

  @Delete(':scheduleId')
  @HttpCode(204)
  delete(
    @Param('scheduleId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.schedules.delete(id, ownerId);
  }

  @RouteOutcome((page: ScheduleRunsPage) => ({ count: page.runs.length }))
  @Get(':scheduleId/runs')
  runs(
    @Param('scheduleId') id: string,
    @Query(new ZodValidationPipe(ScheduleRunsQuerySchema))
    query: ScheduleRunsQuery,
    @Req() req: AuthedRequest,
  ): Promise<ScheduleRunsPage> {
    const ownerId = req.user.id;
    return this.schedules.runs(id, ownerId, query.cursor);
  }
}
