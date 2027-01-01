import { Inject, Injectable } from '@nestjs/common';

import { ConversationOperations } from '@overture-os/agents';
import type { ThreadDocumentsView } from '@overture-os/contracts';
import { DocumentsRepository } from '@overture-os/db';

import { ownedRoot } from '../threads/owned-root';

import { toDocumentSummary } from './document-view';

/** The list of the documents of a conversation's runs, for its owner. */
@Injectable()
export class ConversationDocumentsService {
  constructor(
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(DocumentsRepository)
    private readonly documentRows: DocumentsRepository,
  ) {}

  /** The documents of every run in the conversation, most recently changed first. */
  async documents(
    threadId: string,
    ownerId: string,
  ): Promise<ThreadDocumentsView> {
    await ownedRoot(this.conversationOps, threadId, ownerId);
    const rows = await this.documentRows.listInTree(threadId);
    return { documents: rows.map((row) => toDocumentSummary(row, threadId)) };
  }
}
