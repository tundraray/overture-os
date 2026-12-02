import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  type Section,
  type SectionNameRequest,
  SectionNameRequestSchema,
  type SectionOrderRequest,
  SectionOrderRequestSchema,
} from '@overture-os/contracts';
import { loggedRoute } from '../../common/logged-route';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';
import { chatRoute, type Command } from '../chat.errors';
import { SectionsService } from './sections.service';

/**
 * The employee's sections of his conversation list (history-organisation design-server.md, «Разделы»): its own
 * controller, since a section belongs to no conversation. The employee is the session's; a missing, another's and a
 * malformed id answer the same 404 `SECTION_NOT_FOUND`. The log record carries ids and counts, never a name.
 */
@Controller('sections')
export class SectionsController {
  private readonly logger: Logger;

  constructor(
    private readonly sections: SectionsService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.sections' });
  }

  @Post()
  @HttpCode(201)
  create(
    @Body(new ZodValidationPipe(SectionNameRequestSchema))
    body: SectionNameRequest,
    @Req() req: AuthedRequest,
  ): Promise<Section> {
    const ownerId = req.user.id;
    return this.run({
      route: 'POST /sections',
      fields: { ownerId },
      work: () => this.sections.create(ownerId, body.name),
      outcomeOf: (section) => ({ sectionId: section.id }),
    });
  }

  @Put('order')
  @HttpCode(204)
  reorder(
    @Body(new ZodValidationPipe(SectionOrderRequestSchema))
    body: SectionOrderRequest,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.run({
      route: 'PUT /sections/order',
      fields: { ownerId, requested: body.sectionIds.length },
      work: () => this.sections.reorder(ownerId, body.sectionIds),
    });
  }

  @Patch(':sectionId')
  rename(
    @Param('sectionId') sectionId: string,
    @Body(new ZodValidationPipe(SectionNameRequestSchema))
    body: SectionNameRequest,
    @Req() req: AuthedRequest,
  ): Promise<Section> {
    const ownerId = req.user.id;
    return this.run({
      route: 'PATCH /sections/:sectionId',
      fields: { ownerId, sectionId },
      work: () => this.sections.rename(sectionId, ownerId, body.name),
    });
  }

  @Delete(':sectionId')
  @HttpCode(204)
  remove(
    @Param('sectionId') sectionId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.run({
      route: 'DELETE /sections/:sectionId',
      fields: { ownerId, sectionId },
      work: () => this.sections.remove(sectionId, ownerId),
    });
  }

  private run<T>(command: Command<T>): Promise<T> {
    return loggedRoute(this.logger, command, chatRoute('SECTION_NOT_FOUND'));
  }
}
