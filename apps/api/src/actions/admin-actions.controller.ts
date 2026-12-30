import { Controller, Get, Query } from '@nestjs/common';

import {
  AdminActionListQuerySchema,
  type AdminActionListQuery,
  type AdminActionPage,
} from '@overture-os/contracts';

import {
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';

import { ActionsService } from './actions.service';

/** The journal of external actions for an administrator. */
@Controller('admin/actions')
@AdminOnly()
export class AdminActionsController {
  constructor(private readonly actions: ActionsService) {}

  /** A page of 50, last sent first; 400 VALIDATION_FAILED on a bad query or cursor. */
  @RouteRequest((_body, query) =>
    validFields(AdminActionListQuerySchema, query, ({ cursor }) => ({
      firstPage: cursor === undefined,
    })),
  )
  @RouteOutcome((page: AdminActionPage) => ({ count: page.actions.length }))
  @Get()
  list(
    @Query(new ZodValidationPipe(AdminActionListQuerySchema))
    query: AdminActionListQuery,
  ): Promise<AdminActionPage> {
    return this.actions.list(query);
  }
}
