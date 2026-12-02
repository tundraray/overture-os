import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  MentionOptionsQuerySchema,
  type MentionOptionsQuery,
  type MentionOptionsResponse,
} from '@overture-os/contracts';
import { loggedRoute } from '../../common/logged-route';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';
import { chatRoute } from '../chat.errors';
import { MentionsService } from './mentions.service';

/**
 * GET /api/mentions (composer-context design-server.md, Contract Definitions): the mention options of the employee
 * of the session. The log record carries the query's length, never its text (§Security Considerations).
 */
@Controller('mentions')
export class MentionsController {
  private readonly logger: Logger;

  constructor(
    private readonly mentions: MentionsService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.mentions' });
  }

  @Get()
  options(
    @Query(new ZodValidationPipe(MentionOptionsQuerySchema))
    query: MentionOptionsQuery,
    @Req() req: AuthedRequest,
  ): Promise<MentionOptionsResponse> {
    const ownerId = req.user.id;
    return loggedRoute(
      this.logger,
      {
        route: 'GET /mentions',
        fields: {
          ownerId,
          queryLength: query.q?.length ?? 0,
          threadId: query.threadId ?? null,
        },
        work: () => this.mentions.options(ownerId, query),
        outcomeOf: (options) => ({
          conversations: options.conversations.length,
          documents: options.documents.length,
          tasks: options.tasks.length,
        }),
      },
      chatRoute(),
    );
  }
}
