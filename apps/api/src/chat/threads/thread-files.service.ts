import { Inject, Injectable } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import { ConversationFiles, ConversationOperations } from '@overture-os/agents';
import type { ThreadFilesResponse } from '@overture-os/contracts';
import type { FileRow } from '@overture-os/db';
import { isUuid } from '../../common/is-uuid';
import { ownedRoot } from './owned-root';
import { httpError } from '../../common/api-error';

/** The files of a conversation's tree for its owner (conversation-files Flow 3). */
@Injectable()
export class ThreadFilesService {
  constructor(
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(ConversationFiles) private readonly files: ConversationFiles,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /** The files the entries of the conversation's tree refer to, newest first (conversation-files Flow 3). */
  async fileList(
    threadId: string,
    ownerId: string,
  ): Promise<ThreadFilesResponse> {
    await ownedRoot(this.conversationOps, threadId, ownerId);
    return { files: await this.files.listInTree(threadId, ownerId) };
  }

  /**
   * One file of the conversation with its bytes. An id that is not a UUID, another's, a missing file and one no entry
   * of the tree refers to (an upload never sent included) are `FILE_NOT_FOUND` (DC-13, DC-14).
   */
  async file(
    threadId: string,
    ownerId: string,
    fileId: string,
  ): Promise<FileRow> {
    await ownedRoot(this.conversationOps, threadId, ownerId);
    const file = isUuid(fileId)
      ? await this.files.findInTree(threadId, fileId, ownerId)
      : undefined;
    if (file === undefined) throw httpError('FILE_NOT_FOUND');
    this.logger.info('conversation file read', {
      ownerId,
      threadId,
      fileId,
      name: file.name,
      kind: file.kind,
      size: file.size,
    });
    return file;
  }
}
