import { Controller, Get, Query, Req } from '@nestjs/common';

import {
  ConversationSearchQuerySchema,
  type ConversationSearchQuery,
  type ConversationSearchResponse,
} from '@overture-os/contracts';

import {
  PackageErrors,
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../../common/route-logging.interceptor';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';

import { ConversationSearchService } from './conversation-search.service';

/**
 * GET /api/search (conversation-search design): the matches of the user of the session.
 * Its own controller: under `threads` the path would fall into `:threadId`. The log record carries the
 * query's length and word count, never its text (§Security Considerations).
 */
@Controller('search')
export class SearchController {
  constructor(private readonly conversationSearch: ConversationSearchService) {}

  @RouteRequest((_body, query) =>
    validFields(
      ConversationSearchQuerySchema,
      query,
      ({ q, cursor, archived, threadId }) => ({
        queryLength: q.length,
        wordCount: q.split(/\s+/).length,
        hasCursor: cursor !== undefined,
        archived: archived === 'true',
        threadId: threadId ?? null,
      }),
    ),
  )
  @RouteOutcome((page: ConversationSearchResponse) => ({
    count: page.matches.length,
    hasNextPage: page.nextCursor !== null,
  }))
  @PackageErrors()
  @Get()
  search(
    @Query(new ZodValidationPipe(ConversationSearchQuerySchema))
    query: ConversationSearchQuery,
    @Req() req: AuthedRequest,
  ): Promise<ConversationSearchResponse> {
    const ownerId = req.user.id;
    return this.conversationSearch.search(ownerId, query);
  }
}
