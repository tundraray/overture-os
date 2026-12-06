import { Controller, Get, Query, Req } from '@nestjs/common';
import {
  type ArchiveResponse,
  ThreadListQuerySchema,
  type ThreadListQuery,
} from '@overture-os/contracts';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';
import { ConversationsService } from './conversations.service';
import {
  RouteOutcome,
  RouteRequest,
  validFields,
  PackageErrors,
} from '../../common/route-logging.interceptor';

/**
 * GET /api/archive (history-organisation design-server.md, KD-3): the archived conversations of the employee of the
 * session. Its own controller: under `threads` the path would fall into `:threadId`.
 */
@Controller('archive')
export class ArchiveController {
  constructor(private readonly conversations: ConversationsService) {}

  @RouteRequest((_body, query) =>
    validFields(ThreadListQuerySchema, query, ({ cursor }) => ({
      hasCursor: cursor !== undefined,
    })),
  )
  @RouteOutcome((page: ArchiveResponse) => ({
    count: page.threads.length,
    hasNextPage: page.nextCursor !== null,
  }))
  @PackageErrors()
  @Get()
  list(
    @Query(new ZodValidationPipe(ThreadListQuerySchema)) query: ThreadListQuery,
    @Req() req: AuthedRequest,
  ): Promise<ArchiveResponse> {
    const ownerId = req.user.id;
    return this.conversations.archive(ownerId, query.cursor);
  }
}
