import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import {
  type Section,
  type SectionNameRequest,
  SectionNameRequestSchema,
  type SectionOrderRequest,
  SectionOrderRequestSchema,
} from '@overture-os/contracts';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';
import { SectionsService } from './sections.service';
import {
  RouteOutcome,
  RouteRequest,
  validFields,
  PackageErrors,
} from '../../common/route-logging.interceptor';

/**
 * The employee's sections of his conversation list (history-organisation design-server.md, «Разделы»): its own
 * controller, since a section belongs to no conversation. The employee is the session's; a missing, another's and a
 * malformed id answer the same 404 `SECTION_NOT_FOUND`. The log record carries ids and counts, never a name.
 */
@PackageErrors('SECTION_NOT_FOUND')
@Controller('sections')
export class SectionsController {
  constructor(private readonly sections: SectionsService) {}

  @RouteOutcome((section: Section) => ({ sectionId: section.id }))
  @Post()
  @HttpCode(201)
  create(
    @Body(new ZodValidationPipe(SectionNameRequestSchema))
    body: SectionNameRequest,
    @Req() req: AuthedRequest,
  ): Promise<Section> {
    const ownerId = req.user.id;
    return this.sections.create(ownerId, body.name);
  }

  @RouteRequest((body) =>
    validFields(SectionOrderRequestSchema, body, (request) => ({
      requested: request.sectionIds.length,
    })),
  )
  @Put('order')
  @HttpCode(204)
  reorder(
    @Body(new ZodValidationPipe(SectionOrderRequestSchema))
    body: SectionOrderRequest,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.sections.reorder(ownerId, body.sectionIds);
  }

  @Patch(':sectionId')
  rename(
    @Param('sectionId') sectionId: string,
    @Body(new ZodValidationPipe(SectionNameRequestSchema))
    body: SectionNameRequest,
    @Req() req: AuthedRequest,
  ): Promise<Section> {
    const ownerId = req.user.id;
    return this.sections.rename(sectionId, ownerId, body.name);
  }

  @Delete(':sectionId')
  @HttpCode(204)
  remove(
    @Param('sectionId') sectionId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.sections.remove(sectionId, ownerId);
  }
}
