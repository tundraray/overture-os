import { Body, Controller, Get, Put, Req } from '@nestjs/common';

import {
  UpdateModelDefaultsBodySchema,
  type ModelDefaults,
  type UpdateModelDefaultsBody,
} from '@overture-os/contracts';

import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';

import { AccessAdminService } from './access-admin.service';

/**
 * The default chat and embedding models for an administrator (design-core.md of model-providers, Contract
 * Definitions). The service checks and audits the change in one transaction.
 */
@Controller('admin/model-defaults')
@AdminOnly()
export class AdminModelDefaultsController {
  constructor(private readonly access: AccessAdminService) {}

  /** `ModelDefaults`. */
  @Get()
  read(): Promise<ModelDefaults> {
    return this.access.modelDefaults();
  }

  /** `ModelDefaults`; 422 MODEL_DEFAULT_INVALID with `reason` and the rejected id in `model` (AC-06.2). */
  @Put()
  update(
    @Body(new ZodValidationPipe(UpdateModelDefaultsBodySchema))
    body: UpdateModelDefaultsBody,
    @Req() req: AuthedRequest,
  ): Promise<ModelDefaults> {
    return this.access.setModelDefaults(req.user.id, body);
  }
}
