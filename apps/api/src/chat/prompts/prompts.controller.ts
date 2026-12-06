import { Controller, Get, Query, Req } from '@nestjs/common';
import {
  PromptHistoryQuerySchema,
  type PromptHistoryQuery,
  type PromptHistoryResponse,
} from '@overture-os/contracts';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';
import { PromptsService } from './prompts.service';
import {
  RouteOutcome,
  RouteRequest,
  validFields,
  PackageErrors,
} from '../../common/route-logging.interceptor';

/**
 * GET /api/prompts (composer-context design-server.md, Contract Definitions): the sent texts of the employee of the
 * session. The log record carries the owner, the conversation filter and the number of rows, never the query's text
 * (§Security Considerations).
 */
@Controller('prompts')
export class PromptsController {
  constructor(private readonly prompts: PromptsService) {}

  @RouteRequest((_body, query) =>
    validFields(PromptHistoryQuerySchema, query, ({ threadId, q, cursor }) => ({
      threadId: threadId ?? null,
      queryLength: q?.length ?? 0,
      hasCursor: cursor !== undefined,
    })),
  )
  @RouteOutcome((page: PromptHistoryResponse) => ({
    count: page.prompts.length,
    hasNextPage: page.nextCursor !== null,
  }))
  @PackageErrors('THREAD_NOT_FOUND')
  @Get()
  page(
    @Query(new ZodValidationPipe(PromptHistoryQuerySchema))
    query: PromptHistoryQuery,
    @Req() req: AuthedRequest,
  ): Promise<PromptHistoryResponse> {
    const ownerId = req.user.id;
    return this.prompts.page(ownerId, query);
  }
}
