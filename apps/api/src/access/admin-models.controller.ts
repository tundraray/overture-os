import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';

import { AgentsProviders } from '@overture-os/agents';
import {
  CreateCatalogModelsBodySchema,
  modelProvider,
  UpdateCatalogModelBodySchema,
  type CatalogModel,
  type CreateCatalogModelsBody,
  type UpdateCatalogModelBody,
} from '@overture-os/contracts';

import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';

import { AccessAdminService } from './access-admin.service';
import { AccessService } from './access.service';

/**
 * The model catalogue for an administrator (design-access.md, Contract Definitions).
 * The model id is a path segment encoded by the client (`anthropic%2F…`); Nest hands it decoded.
 * The service audits every write in the write's transaction; the kind of a new model's provider comes from
 * `AgentsProviders` (port-module-split.md).
 */
@Controller('admin/models')
@AdminOnly()
export class AdminModelsController {
  constructor(
    private readonly access: AccessAdminService,
    private readonly gate: AccessService,
    @Inject(AgentsProviders) private readonly providers: AgentsProviders,
  ) {}

  /** The catalogue by name. */
  @Get()
  list(): Promise<CatalogModel[]> {
    return this.gate.listModels();
  }

  /**
   * 201 the added models in the order of the body, all or none (model-catalogue KD-3); 409 MODEL_ID_TAKEN,
   * 422 MODEL_PROVIDER_INVALID with `reason`, both with the model in `model`.
   */
  @Post()
  async create(
    @Body(new ZodValidationPipe(CreateCatalogModelsBodySchema))
    body: CreateCatalogModelsBody,
    @Req() req: AuthedRequest,
  ): Promise<CatalogModel[]> {
    const kinds = await this.providers.kindsOf([
      ...new Set(body.models.map((model) => modelProvider(model.id))),
    ]);
    return this.access.createModels(req.user.id, body, kinds);
  }

  /** The new price counts from the next call. 404 MODEL_NOT_FOUND. */
  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateCatalogModelBodySchema))
    body: UpdateCatalogModelBody,
    @Req() req: AuthedRequest,
  ): Promise<CatalogModel> {
    return this.access.updateModel(req.user.id, id, body);
  }

  /** 204; the model's grants go by cascade. 404 MODEL_NOT_FOUND. */
  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string, @Req() req: AuthedRequest): Promise<void> {
    return this.access.deleteModel(req.user.id, id);
  }
}
