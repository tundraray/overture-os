import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  type ArchiveResponse,
  ThreadListQuerySchema,
  type ThreadListQuery,
} from '@overture-os/contracts';
import { loggedRoute } from '../../common/logged-route';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';
import { chatRoute } from '../chat.errors';
import { ConversationsService } from './conversations.service';

/**
 * GET /api/archive (history-organisation design-server.md, KD-3): the archived conversations of the employee of the
 * session. Its own controller: under `threads` the path would fall into `:threadId`.
 */
@Controller('archive')
export class ArchiveController {
  private readonly logger: Logger;

  constructor(
    private readonly conversations: ConversationsService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.archive' });
  }

  @Get()
  list(
    @Query(new ZodValidationPipe(ThreadListQuerySchema)) query: ThreadListQuery,
    @Req() req: AuthedRequest,
  ): Promise<ArchiveResponse> {
    const ownerId = req.user.id;
    return loggedRoute(
      this.logger,
      {
        route: 'GET /archive',
        fields: { ownerId, hasCursor: query.cursor !== undefined },
        work: () => this.conversations.archive(ownerId, query.cursor),
        outcomeOf: (page) => ({
          count: page.threads.length,
          hasNextPage: page.nextCursor !== null,
        }),
      },
      chatRoute(),
    );
  }
}
