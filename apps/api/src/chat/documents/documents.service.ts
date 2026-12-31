import { Inject, Injectable } from '@nestjs/common';

import {
  NotepadDocuments,
  signalChange,
  type UserAccept,
  type UserRead,
  type UserReject,
  type UserRevert,
} from '@overture-os/agents';
import type {
  AcceptProposalBody,
  Document,
  DocumentVersion,
  DocumentVersionsView,
  RejectProposalBody,
  RevertDocumentBody,
  SaveDocumentBody,
} from '@overture-os/contracts';
import {
  Db,
  DocumentsRepository,
  RuntimeTasksRepository,
  TrainingsRepository,
} from '@overture-os/db';

import { apiError, httpError } from '../../common/api-error';
import { documentNumber } from '../../common/document-number';
import { ItemAccess, liveThreadId } from '../../space/item-access';
import { TrainingService } from '../../training/training.service';

import { toDocument, toDocumentVersionSummary } from './document-view';

/**
 * The operations of one document for its owner and its holders: the reading, the versions and a person's changes. The
 * document comes only from `ItemAccess`, which checks the access every operation needs.
 */
@Injectable()
export class DocumentsService {
  constructor(
    private readonly db: Db,
    private readonly access: ItemAccess,
    @Inject(DocumentsRepository)
    private readonly documentRows: DocumentsRepository,
    /** The rule of changing a document. */
    @Inject(NotepadDocuments) private readonly notepad: NotepadDocuments,
    /** The sender of the conversation's own events (`signalChange`). */
    @Inject(RuntimeTasksRepository)
    private readonly signals: RuntimeTasksRepository,
    /** The rule of a trainer's conversation: whether it takes a message, so whether its documents are read-only. */
    private readonly training: TrainingService,
    private readonly trainings: TrainingsRepository,
  ) {}

  async document(viewerId: string, documentId: string): Promise<Document> {
    const opened = await this.access.document(viewerId, documentId, 'view');
    return toDocument(
      opened,
      opened.access === 'owner' && (await this.readOnly(opened.item.rootId)),
    );
  }

  /** The person's text as a new version from `expectedVersion`; with `expectedProposalAt` that proposal is gone. */
  save(
    viewerId: string,
    documentId: string,
    body: SaveDocumentBody,
  ): Promise<Document> {
    return this.change(viewerId, documentId, (read) =>
      this.notepad.saveByUser(read, body),
    );
  }

  /** The text of `body.version` as a new version `reverted`. */
  revert(
    viewerId: string,
    documentId: string,
    body: RevertDocumentBody,
  ): Promise<Document> {
    return this.change(viewerId, documentId, (read) =>
      this.notepad.revertByUser(read, body),
    );
  }

  /** The proposal's text as a new version `accepted`. */
  acceptProposal(
    viewerId: string,
    documentId: string,
    body: AcceptProposalBody,
  ): Promise<Document> {
    return this.change(viewerId, documentId, (read) =>
      this.notepad.acceptByUser(read, body),
    );
  }

  /** The proposal is gone, the saved text stays. */
  rejectProposal(
    viewerId: string,
    documentId: string,
    body: RejectProposalBody,
  ): Promise<Document> {
    return this.change(viewerId, documentId, (read) =>
      this.notepad.rejectByUser(read, body),
    );
  }

  /** The document's versions, newest first, without texts. */
  async versions(
    viewerId: string,
    documentId: string,
  ): Promise<DocumentVersionsView> {
    const { item } = await this.access.document(viewerId, documentId, 'edit');
    const versions = await this.documentRows.versions(item.id);
    return { versions: versions.map(toDocumentVersionSummary) };
  }

  /** One version with its text; a number the document never had is 404. */
  async version(
    viewerId: string,
    documentId: string,
    version: string,
  ): Promise<DocumentVersion> {
    const { item } = await this.access.document(viewerId, documentId, 'edit');
    const number = documentNumber(version);

    const found =
      number === undefined
        ? undefined
        : await this.documentRows.version(item.id, number);

    if (found === undefined) throw httpError('DOCUMENT_NOT_FOUND');

    return { ...toDocumentVersionSummary(found), text: found.text };
  }

  /** The document's conversation takes no changes: a trainer's conversation while it takes no message. */
  async readOnly(rootId: string): Promise<boolean> {
    const training = await this.trainings.find(rootId);
    return (
      training !== undefined &&
      (await this.training.closedReason(training)) !== null
    );
  }

  /**
   * A person's change of a document: the access, the read-only rule, then one transaction with the change, the live
   * `documents` signal to the owner of a live conversation and the document read back. 404 → 403 → 409 read-only → 409
   * version → 404 proposal → 409 proposal changed → 400 source.
   */
  private async change(
    viewerId: string,
    documentId: string,
    write: (read: UserRead) => Promise<UserRevert | UserAccept | UserReject>,
  ): Promise<Document> {
    const { access, item } = await this.access.document(
      viewerId,
      documentId,
      'edit',
    );

    if (await this.readOnly(item.rootId)) throw httpError('DOCUMENT_READ_ONLY');

    return this.db.transaction(async () => {
      const outcome = await write({ ...item, userId: viewerId });
      if (outcome.kind === 'no_proposal') throw httpError('PROPOSAL_NOT_FOUND');
      if (outcome.kind === 'proposal_changed') {
        throw httpError('PROPOSAL_CHANGED');
      }
      if (outcome.kind === 'changed') {
        throw httpError('DOCUMENT_VERSION_CONFLICT');
      }
      if (outcome.kind === 'invalid_source') {
        throw apiError(400, 'VALIDATION_FAILED', [
          'version: the current version or a version the document never had',
        ]);
      }

      const threadId = liveThreadId(item);
      if (threadId !== null) {
        await signalChange(this.signals, {
          ownerId: item.ownerId,
          threadId,
          kind: 'documents',
        });
      }

      const written = await this.documentRows.find(item.id);
      if (written === undefined) {
        throw new Error(`Document ${item.id} is gone while written`);
      }

      return toDocument({ access, item: written }, false);
    });
  }
}
