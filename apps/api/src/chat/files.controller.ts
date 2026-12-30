import {
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';

import {
  ConversationFiles,
  downloadMediaType,
  FileNameSchema,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  FileKindSchema,
  type FileItem,
  type FileSummary,
} from '@overture-os/contracts';

import { httpError } from '../common/api-error';
import { personName } from '../common/person-name';
import {
  PackageErrors,
  RouteOutcome,
} from '../common/route-logging.interceptor';
import type { AuthedRequest } from '../identity/auth-user';
import {
  ItemAccess,
  liveThreadId,
  type FileItemRow,
  type Opened,
} from '../space/item-access';

import { receiveForm } from './receive-form';

/**
 * `Content-Disposition` of a download: always an attachment, the name in UTF-8 (RFC 6266) with an ASCII fallback for
 * old clients, so an uploaded HTML never opens as a page of the product's address (binary-route.md).
 */
function attachment(name: string): string {
  const fallback = name.replaceAll(/[^\x20-\x7e]|["\\%]/g, '_');
  const encoded = encodeURIComponent(name).replaceAll(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/** A file or a picture as the viewer's access shows it: only its owner learns of the conversation. */
function toFileItem({ access, item }: Opened<FileItemRow>): FileItem {
  const file = {
    id: item.id,
    name: item.name,
    mediaType: item.mediaType,
    kind: FileKindSchema.parse(item.kind),
    size: item.size,
    createdAt: item.createdAt.toISOString(),
    owner: {
      id: item.ownerId,
      name: personName(item.ownerName, item.ownerEmail),
    },
  };
  return access === 'owner'
    ? { ...file, access, threadId: liveThreadId(item) }
    : { ...file, access: 'view' };
}

/**
 * Upload of a conversation file (conversation-files design-server.md, KD-1, KD-3, Flow 1): before any message and any
 * conversation, owned by the user of the session. The limit of `file_settings` is read for this request. The log
 * record holds the file's id, name, kind and size, never its bytes (NFR-01). One file and its bytes are read at the
 * file's own address by its owner and its holders; a missing, a closed and a malformed `fileId` answer alike, 404.
 */
@Controller('files')
export class FilesController {
  private readonly logger: Logger;

  constructor(
    @Inject(ConversationFiles) private readonly files: ConversationFiles,
    private readonly access: ItemAccess,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.files' });
  }

  /** 201 with the summary of the file. */
  @RouteOutcome(({ id, name, kind, size }: FileSummary) => ({
    fileId: id,
    name,
    kind,
    size,
  }))
  @PackageErrors()
  @Post()
  @HttpCode(201)
  async upload(
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<FileSummary> {
    const ownerId = req.user.id;
    const { file } = await receiveForm(
      req,
      res,
      { maxFileMb: await this.files.maxFileMb(), fields: 0 },
      this.logger,
    );
    const name = FileNameSchema.safeParse(file.originalname);
    if (!name.success) throw httpError('VALIDATION_FAILED');
    return this.files.upload({
      ownerId,
      name: name.data,
      bytes: file.buffer,
      declaredType: file.mimetype,
    });
  }

  @RouteOutcome(({ access, kind, size }: FileItem) => ({ access, kind, size }))
  @Get(':fileId')
  async file(
    @Param('fileId') fileId: string,
    @Req() req: AuthedRequest,
  ): Promise<FileItem> {
    return toFileItem(await this.access.file(req.user.id, fileId, 'view'));
  }

  /** The bytes of the file as an attachment. */
  @RouteOutcome((file: StreamableFile) => ({ size: file.getHeaders().length }))
  @Get(':fileId/content')
  @Header('X-Content-Type-Options', 'nosniff')
  async content(
    @Param('fileId') fileId: string,
    @Req() req: AuthedRequest,
  ): Promise<StreamableFile> {
    const { item } = await this.access.file(req.user.id, fileId, 'view');
    const bytes = await this.files.bytesOf(item.id, item.ownerId);
    if (bytes === undefined) throw httpError('FILE_NOT_FOUND');
    return new StreamableFile(bytes, {
      type: downloadMediaType(item),
      disposition: attachment(item.name),
      length: item.size,
    });
  }
}
