import { Inject, Injectable } from '@nestjs/common';

import { ConversationFiles, ConversationOperations } from '@overture-os/agents';
import type { ThreadFilesResponse } from '@overture-os/contracts';

import { ownedRoot } from './owned-root';

/** The files of a conversation's tree for its owner. */
@Injectable()
export class ThreadFilesService {
  constructor(
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(ConversationFiles) private readonly files: ConversationFiles,
  ) {}

  /** The files the entries of the conversation's tree refer to, newest first. */
  async fileList(
    threadId: string,
    ownerId: string,
  ): Promise<ThreadFilesResponse> {
    await ownedRoot(this.conversationOps, threadId, ownerId);
    return { files: await this.files.listInTree(threadId, ownerId) };
  }
}
