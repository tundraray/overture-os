import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Req,
} from '@nestjs/common';

import {
  ItemAudienceBodySchema,
  ProjectNameRequestSchema,
  ProjectPreferencesSchema,
  type ItemAudience,
  type ItemAudienceBody,
  type Project,
  type ProjectListResponse,
  type ProjectNameRequest,
  type ProjectPreferences,
  type ProjectView,
} from '@overture-os/contracts';

import {
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';
import { audienceFields } from '../library/records/audience-fields';

import { ProjectsService } from './projects.service';

/**
 * The projects the user sees. A missing, a closed and a malformed id answer the same 404 `PROJECT_NOT_FOUND`; what only
 * the owner may do answers a holder 403 `ITEM_FORBIDDEN`.
 */
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @RouteOutcome(({ projects }: ProjectListResponse) => ({
    count: projects.length,
  }))
  @Get()
  list(@Req() req: AuthedRequest): Promise<ProjectListResponse> {
    return this.projects.list(req.user.id);
  }

  @RouteOutcome((project: Project) => ({ projectId: project.id }))
  @Post()
  create(
    @Body(new ZodValidationPipe(ProjectNameRequestSchema))
    body: ProjectNameRequest,
    @Req() req: AuthedRequest,
  ): Promise<Project> {
    return this.projects.create(req.user, body.name);
  }

  @Get(':projectId')
  view(
    @Param('projectId') projectId: string,
    @Req() req: AuthedRequest,
  ): Promise<ProjectView> {
    return this.projects.view(projectId, req.user.id);
  }

  @Patch(':projectId')
  rename(
    @Param('projectId') projectId: string,
    @Body(new ZodValidationPipe(ProjectNameRequestSchema))
    body: ProjectNameRequest,
    @Req() req: AuthedRequest,
  ): Promise<Project> {
    return this.projects.rename(projectId, req.user.id, body.name);
  }

  /** 403 ADMIN_REQUIRED, 422 RECORD_REJECTED `holder_not_found`, 400 — a level above `view`. */
  @RouteRequest(audienceFields)
  @Put(':projectId/shares')
  setShares(
    @Param('projectId') projectId: string,
    @Body(new ZodValidationPipe(ItemAudienceBodySchema))
    body: ItemAudienceBody,
    @Req() req: AuthedRequest,
  ): Promise<ItemAudience> {
    return this.projects.setShares(projectId, req.user, body);
  }

  @RouteRequest((body) =>
    validFields(ProjectPreferencesSchema, body, (preferences) => preferences),
  )
  @Put(':projectId/preferences')
  @HttpCode(204)
  setPreferences(
    @Param('projectId') projectId: string,
    @Body(new ZodValidationPipe(ProjectPreferencesSchema))
    body: ProjectPreferences,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.projects.setPreferences(projectId, req.user.id, body);
  }
}
