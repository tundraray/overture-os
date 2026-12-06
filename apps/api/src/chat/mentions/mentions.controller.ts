import { Controller, Get, Query, Req } from '@nestjs/common';
import {
  MentionOptionsQuerySchema,
  type MentionOptionsQuery,
  type MentionOptionsResponse,
} from '@overture-os/contracts';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';
import { MentionsService } from './mentions.service';
import {
  RouteOutcome,
  RouteRequest,
  validFields,
  PackageErrors,
} from '../../common/route-logging.interceptor';

/**
 * GET /api/mentions (composer-context design-server.md, Contract Definitions): the mention options of the employee
 * of the session. The log record carries the query's length, never its text (§Security Considerations).
 */
@Controller('mentions')
export class MentionsController {
  constructor(private readonly mentions: MentionsService) {}

  @RouteRequest((_body, query) =>
    validFields(MentionOptionsQuerySchema, query, ({ q, threadId }) => ({
      queryLength: q?.length ?? 0,
      threadId: threadId ?? null,
    })),
  )
  @RouteOutcome((options: MentionOptionsResponse) => ({
    conversations: options.conversations.length,
    documents: options.documents.length,
    tasks: options.tasks.length,
  }))
  @PackageErrors()
  @Get()
  options(
    @Query(new ZodValidationPipe(MentionOptionsQuerySchema))
    query: MentionOptionsQuery,
    @Req() req: AuthedRequest,
  ): Promise<MentionOptionsResponse> {
    const ownerId = req.user.id;
    return this.mentions.options(ownerId, query);
  }
}
