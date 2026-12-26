import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  type ItemAudience,
  type ItemAudienceBody,
  ItemAudienceBodySchema,
  type SharedItemKind,
  SharedItemKindSchema,
  type SpacePage,
  type SpaceQuery,
  SpaceQuerySchema,
} from '@overture-os/contracts';
import {
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';
import { SpaceService } from './space.service';

/**
 * Space: the viewer's items and those opened to him, and the holders and the deletion of a document or a file, for its
 * owner only. An app keeps its library routes.
 */
@Controller('space')
export class SpaceController {
  constructor(private readonly space: SpaceService) {}

  @RouteRequest((_body, query) =>
    validFields(SpaceQuerySchema, query, ({ group, filter, cursor }) => ({
      group,
      filter,
      firstPage: cursor === undefined,
    })),
  )
  @RouteOutcome((page: SpacePage) => ({
    count: page.items.length,
    total: page.total,
  }))
  @Get()
  list(
    @Query(new ZodValidationPipe(SpaceQuerySchema)) query: SpaceQuery,
    @Req() req: AuthedRequest,
  ): Promise<SpacePage> {
    return this.space.list(req.user.id, query);
  }

  @Get(':kind/:id/audience')
  audience(
    @Param('kind', new ZodValidationPipe(SharedItemKindSchema))
    kind: SharedItemKind,
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<ItemAudience> {
    return this.space.audience(req.user, kind, id);
  }

  /** 403 ADMIN_REQUIRED, 422 RECORD_REJECTED `holder_not_found`, 400 — a file shared above `view`. */
  @RouteRequest((body) =>
    validFields(ItemAudienceBodySchema, body, (audience) => ({
      everyone: audience.everyone,
      roles: audience.roles.length,
      users: audience.users.length,
    })),
  )
  @Put(':kind/:id/audience')
  setAudience(
    @Param('kind', new ZodValidationPipe(SharedItemKindSchema))
    kind: SharedItemKind,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ItemAudienceBodySchema))
    body: ItemAudienceBody,
    @Req() req: AuthedRequest,
  ): Promise<ItemAudience> {
    return this.space.setAudience(req.user, kind, id, body);
  }

  @Delete(':kind/:id')
  @HttpCode(204)
  delete(
    @Param('kind', new ZodValidationPipe(SharedItemKindSchema))
    kind: SharedItemKind,
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.space.delete(req.user, kind, id);
  }
}
