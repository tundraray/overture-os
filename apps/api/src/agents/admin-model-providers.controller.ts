import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  CreateModelProviderBodySchema,
  UpdateModelProviderBodySchema,
  type CreateModelProviderBody,
  type ModelProviderCheck,
  type ModelProviderView,
  type ProviderModelsLoad,
  type UpdateModelProviderBody,
} from '@overture-os/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';
import { ModelProvidersAdminService } from './model-providers-admin.service';

/**
 * The model provider registry for an administrator (design-core.md of model-providers, Contract
 * Definitions): each route calls `ModelProvidersAdminService`.
 */
@Controller('admin/model-providers')
@AdminOnly()
export class AdminModelProvidersController {
  constructor(private readonly providersAdmin: ModelProvidersAdminService) {}

  /** The providers by name. */
  @Get()
  list(): Promise<ModelProviderView[]> {
    return this.providersAdmin.list();
  }

  /** 201 `ModelProviderView`, the provider enabled; 409 MODEL_PROVIDER_NAME_TAKEN. */
  @Post()
  create(
    @Body(new ZodValidationPipe(CreateModelProviderBodySchema))
    body: CreateModelProviderBody,
    @Req() req: AuthedRequest,
  ): Promise<ModelProviderView> {
    return this.providersAdmin.create(req.user.id, body);
  }

  /** `ModelProviderView`; 404 MODEL_PROVIDER_NOT_FOUND. */
  @Get(':name')
  detail(@Param('name') name: string): Promise<ModelProviderView> {
    return this.providersAdmin.detail(name);
  }

  /** `ModelProviderView`; 404 MODEL_PROVIDER_NOT_FOUND. */
  @Patch(':name')
  update(
    @Param('name') name: string,
    @Body(new ZodValidationPipe(UpdateModelProviderBodySchema))
    body: UpdateModelProviderBody,
    @Req() req: AuthedRequest,
  ): Promise<ModelProviderView> {
    return this.providersAdmin.update(req.user.id, name, body);
  }

  /** 204; 409 MODEL_PROVIDER_HAS_MODELS with `count`; 404. */
  @Delete(':name')
  @HttpCode(204)
  remove(
    @Param('name') name: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.providersAdmin.remove(req.user.id, name);
  }

  /** One request with the stored address and key, no model call (FR-15). 404. */
  @Post(':name/check')
  @HttpCode(200)
  check(@Param('name') name: string): Promise<ModelProviderCheck> {
    return this.providersAdmin.check(name);
  }

  /** The provider's model list, each model marked `inCatalogue`. 404 MODEL_PROVIDER_NOT_FOUND. */
  @Get(':name/models')
  models(@Param('name') name: string): Promise<ProviderModelsLoad> {
    return this.providersAdmin.models(name);
  }
}
