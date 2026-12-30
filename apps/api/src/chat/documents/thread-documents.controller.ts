import { Controller, Get, Param, Req } from '@nestjs/common';

import type { ThreadDocumentsView } from '@overture-os/contracts';

import {
  PackageErrors,
  RouteOutcome,
} from '../../common/route-logging.interceptor';
import type { AuthedRequest } from '../../identity/auth-user';

import { ConversationDocumentsService } from './conversation-documents.service';

/** The documents of a conversation's runs. A malformed, missing or foreign `threadId` answers 404 `THREAD_NOT_FOUND`. */
@PackageErrors('THREAD_NOT_FOUND')
@Controller('threads')
export class ThreadDocumentsController {
  constructor(private readonly documents: ConversationDocumentsService) {}

  @RouteOutcome((view: ThreadDocumentsView) => ({
    count: view.documents.length,
  }))
  @Get(':threadId/documents')
  list(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<ThreadDocumentsView> {
    return this.documents.documents(threadId, req.user.id);
  }
}
