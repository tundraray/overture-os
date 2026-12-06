import {
  Controller,
  Get,
  Header,
  Param,
  Req,
  StreamableFile,
} from '@nestjs/common';
import { downloadMediaType } from '@overture-os/agents';
import type { ThreadFilesResponse } from '@overture-os/contracts';
import type { AuthedRequest } from '../../identity/auth-user';
import { ThreadFilesService } from './thread-files.service';
import {
  RouteOutcome,
  PackageErrors,
} from '../../common/route-logging.interceptor';

/**
 * `Content-Disposition` of a download: always an attachment, the name in UTF-8 (RFC 6266) with an ASCII fallback for
 * old clients, so an uploaded HTML never opens as a page of the product's address (binary-route.md).
 */
function attachment(name: string): string {
  const fallback = name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * The files of a conversation's tree (conversation-files Flow 3): the list and one file's bytes as an attachment. A
 * malformed, missing or foreign `threadId` answers 404 `THREAD_NOT_FOUND`.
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

  /** The bytes of a file of the conversation as an attachment; the service logs its id, name, kind and size (NFR-01). */
  @Get(':threadId/files/:fileId')
  @Header('X-Content-Type-Options', 'nosniff')
  async file(
    @Param('threadId') threadId: string,
    @Param('fileId') fileId: string,
    @Req() req: AuthedRequest,
  ): Promise<StreamableFile> {
    const ownerId = req.user.id;
    const file = await this.files.file(threadId, ownerId, fileId);
    return new StreamableFile(file.bytes, {
      type: downloadMediaType(file),
      disposition: attachment(file.name),
      length: file.size,
    });
  }
}
