import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import {
  type AgentMemoryView,
  type MemoryHistoryView,
  type MyMemoryView,
  type RevertMemoryBody,
  RevertMemoryBodySchema,
} from '@overture-os/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';
import { MemoryService } from './memory.service';
import {
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../common/route-logging.interceptor';

/** The memory of a deep agent behind `LibraryService.memoryTarget`: its author, an admin on a built-in one, a plugin's lead (KD-5). */
@Controller('library/:agentId/memory')
export class MemoryController {
  constructor(private readonly memory: MemoryService) {}

  /** `AgentMemoryView`; 404 RECORD_NOT_FOUND, 403 MEMORY_FORBIDDEN. */
  @RouteOutcome((view: AgentMemoryView) => ({ records: view.records.length }))
  @Get()
  view(
    @Param('agentId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<AgentMemoryView> {
    return this.memory.agentMemory(req.user, id);
  }

  /** `MemoryHistoryView`; 404 RECORD_NOT_FOUND (also for a record the agent does not have), 403 MEMORY_FORBIDDEN. */
  @RouteOutcome((view: MemoryHistoryView) => ({
    versions: view.versions.length,
  }))
  @Get(':memoryId/history')
  history(
    @Param('agentId') id: string,
    @Param('memoryId') memoryId: string,
    @Req() req: AuthedRequest,
  ): Promise<MemoryHistoryView> {
    return this.memory.agentHistory(req.user, id, memoryId);
  }

  /** The new `MemoryHistoryView`; 409 RECORD_VERSION_CONFLICT, 400 VALIDATION_FAILED, 404, 403. */
  @RouteRequest((body) =>
    validFields(RevertMemoryBodySchema, body, (request) => ({ ...request })),
  )
  @RouteOutcome((view: MemoryHistoryView) => ({
    version: view.versions[0]?.version,
  }))
  @Post(':memoryId/revert')
  @HttpCode(200)
  revert(
    @Param('agentId') id: string,
    @Param('memoryId') memoryId: string,
    @Body(new ZodValidationPipe(RevertMemoryBodySchema)) body: RevertMemoryBody,
    @Req() req: AuthedRequest,
  ): Promise<MemoryHistoryView> {
    return this.memory.revertAgentMemory(req.user, id, memoryId, body);
  }

  /** 204, also when the agent has no such record; 404, 403. */
  @Delete(':memoryId')
  @HttpCode(204)
  delete(
    @Param('agentId') id: string,
    @Param('memoryId') memoryId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.memory.deleteAgentMemory(req.user, id, memoryId);
  }
}

/** "My memory": the records about the signed-in employee, only theirs, admins included (KD-5, AC-33.2). */
@Controller('memory')
export class MyMemoryController {
  constructor(private readonly memory: MemoryService) {}

  /** `MyMemoryView`. */
  @RouteOutcome((view: MyMemoryView) => ({ records: view.records.length }))
  @Get()
  view(@Req() req: AuthedRequest): Promise<MyMemoryView> {
    return this.memory.myMemory(req.user.id);
  }

  /** `MemoryHistoryView`; 404 RECORD_NOT_FOUND for a missing record or another employee's. */
  @RouteOutcome((view: MemoryHistoryView) => ({
    versions: view.versions.length,
  }))
  @Get(':memoryId/history')
  history(
    @Param('memoryId') memoryId: string,
    @Req() req: AuthedRequest,
  ): Promise<MemoryHistoryView> {
    return this.memory.myHistory(req.user.id, memoryId);
  }

  /** The new `MemoryHistoryView`; 409 RECORD_VERSION_CONFLICT, 400 VALIDATION_FAILED, 404. */
  @RouteRequest((body) =>
    validFields(RevertMemoryBodySchema, body, (request) => ({ ...request })),
  )
  @RouteOutcome((view: MemoryHistoryView) => ({
    version: view.versions[0]?.version,
  }))
  @Post(':memoryId/revert')
  @HttpCode(200)
  revert(
    @Param('memoryId') memoryId: string,
    @Body(new ZodValidationPipe(RevertMemoryBodySchema)) body: RevertMemoryBody,
    @Req() req: AuthedRequest,
  ): Promise<MemoryHistoryView> {
    return this.memory.revertMyMemory(req.user.id, memoryId, body);
  }

  /** 204, also when the record is gone or another employee's: then nothing changes. */
  @Delete(':memoryId')
  @HttpCode(204)
  delete(
    @Param('memoryId') memoryId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.memory.deleteMyMemory(req.user.id, memoryId);
  }
}
