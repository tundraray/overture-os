import { Controller, Get, Param, Req } from '@nestjs/common';

import type { ThreadFilesResponse } from '@overture-os/contracts';

import {
  PackageErrors,
  RouteOutcome,
} from '../../common/route-logging.interceptor';
import type { AuthedRequest } from '../../identity/auth-user';

import { ThreadFilesService } from './thread-files.service';

/**
 * The files of a conversation's tree (conversation-files Flow 3): the list. A malformed, missing or foreign `threadId` answers 404 `THREAD_NOT_FOUND`.
 */
@PackageErrors('THREAD_NOT_FOUND')
@Controller('threads')
export class ThreadFilesController {
  constructor(private readonly files: ThreadFilesService) {}

  /** The files of the conversation's tree (conversation-files Flow 3). */
  @RouteOutcome((view: ThreadFilesResponse) => ({ count: view.files.length }))
  @Get(':threadId/files')
  fileList(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<ThreadFilesResponse> {
    const ownerId = req.user.id;
    return this.files.fileList(threadId, ownerId);
  }
}
