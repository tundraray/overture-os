import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  PromptHistoryQuerySchema,
  type PromptHistoryQuery,
  type PromptHistoryResponse,
} from '@overture-os/contracts';
import { loggedRoute } from '../../common/logged-route';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';
import { chatRoute } from '../chat.errors';
import { PromptsService } from './prompts.service';

/**
 * GET /api/prompts (composer-context design-server.md, Contract Definitions): the sent texts of the employee of the
 * session. The log record carries the owner, the conversation filter and the number of rows, never the query's text
 * (§Security Considerations).
 */
@Controller('prompts')
export class PromptsController {
  private readonly logger: Logger;

  constructor(
    private readonly prompts: PromptsService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.prompts' });
  }

  @Get()
  page(
    @Query(new ZodValidationPipe(PromptHistoryQuerySchema))
    query: PromptHistoryQuery,
    @Req() req: AuthedRequest,
  ): Promise<PromptHistoryResponse> {
    const ownerId = req.user.id;
    return loggedRoute(
      this.logger,
      {
        route: 'GET /prompts',
        fields: {
          ownerId,
          threadId: query.threadId ?? null,
          queryLength: query.q?.length ?? 0,
          hasCursor: query.cursor !== undefined,
        },
        work: () => this.prompts.page(ownerId, query),
        outcomeOf: (page) => ({
          count: page.prompts.length,
          hasNextPage: page.nextCursor !== null,
        }),
      },
      chatRoute('THREAD_NOT_FOUND'),
    );
  }
}
