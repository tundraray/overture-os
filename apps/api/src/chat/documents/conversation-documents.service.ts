import { Inject, Injectable } from '@nestjs/common';
import {
  ConversationOperations,
  type EmployeeAccept,
  type EmployeeRead,
  type EmployeeReject,
  type EmployeeRevert,
  NotepadDocuments,
  signalConversation,
} from '@overture-os/agents';
import {
  type AcceptProposalBody,
  type Document,
  type DocumentSummary,
  type DocumentVersion,
  type DocumentVersionSummary,
  DocumentVersionKindSchema,
  type DocumentVersionsView,
  type RevertDocumentBody,
  type SaveDocumentBody,
  type ThreadDocumentsView,
} from '@overture-os/contracts';
import {
  Db,
  DocumentsRepository,
  RuntimeTasksRepository,
} from '@overture-os/db';
import { isFinished } from '@overture-os/runtime';
import { apiError, httpError } from '../../common/api-error';
import { TrainingService } from '../../training/training.service';
import { documentNumber } from '../mentions/mention-rules';
import { ownedRoot } from '../threads/owned-root';

type TreeDocumentRow = Awaited<
  ReturnType<DocumentsRepository['listInTree']>
>[number];

type TreeDocumentTextRow = NonNullable<
  Awaited<ReturnType<DocumentsRepository['findInTree']>>
>;

/**
 * A document row of the conversation's tree `rootId` as the web reads it (design-notepad.md): it is being written while
 * its run works; a root never finishes, so its own documents — the chat agent's and an import's — are never being
 * written (document-coediting KD-7, DC-9).
 */
function toDocumentSummary(
  {
    conversationId,
    status,
    updatedAt,
    proposalWriter,
    proposalAt,
    proposalBase,
    ...row
  }: TreeDocumentRow,
  rootId: string,
): DocumentSummary {
  return {
    ...row,
    agentId: conversationId,
    writing: conversationId !== rootId && !isFinished(status),
    updatedAt: updatedAt.toISOString(),
    // The proposal's fields are set or empty together (DD Data Model); `afterSave` — the current version is newer
    // than its base (KD-3).
    proposal:
      proposalWriter === null || proposalAt === null || proposalBase === null
        ? null
        : {
            writer: proposalWriter,
            at: proposalAt.toISOString(),
            afterSave: row.version > proposalBase,
          },
  };
}

/** The whole document of the conversation's tree `rootId` as the web reads it. */
function toDocument(
  row: TreeDocumentTextRow,
  rootId: string,
  readOnly: boolean,
): Document {
  return {
    ...toDocumentSummary(row, rootId),
    text: row.text,
    proposalText: row.proposalText,
    readOnly,
  };
}

type DocumentVersionRow = NonNullable<
  Awaited<ReturnType<DocumentsRepository['version']>>
>;

function toDocumentVersionSummary({
  at,
  kind,
  ...row
}: Omit<DocumentVersionRow, 'text'>): DocumentVersionSummary {
  return {
    ...row,
    kind: DocumentVersionKindSchema.parse(kind),
    at: at.toISOString(),
  };
}

/**
 * The documents of a conversation's runs (design-notepad.md, document-coediting): the list, one document, its versions
 * and the employee's writing operations. Every operation first checks the conversation of the owner, as the
 * conversation's other routes do (`ownedRoot`).
 */
@Injectable()
export class ConversationDocumentsService {
  constructor(
    private readonly db: Db,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(DocumentsRepository)
    private readonly documentRows: DocumentsRepository,
    /** The rule of changing a document (document-coediting KD-5). */
    @Inject(NotepadDocuments) private readonly notepad: NotepadDocuments,
    /** The sender of the conversation's own events (`signalConversation`). */
    @Inject(RuntimeTasksRepository)
    private readonly signals: RuntimeTasksRepository,
    /** The rule of a trainer's conversation: whether it takes a message, so whether its documents are read-only. */
    private readonly training: TrainingService,
  ) {}

  /** The documents of every run in the conversation, most recently changed first (KD-7). */
  async documents(
    threadId: string,
    ownerId: string,
  ): Promise<ThreadDocumentsView> {
    await ownedRoot(this.conversationOps, threadId, ownerId);
    const rows = await this.documentRows.listInTree(threadId);
    return { documents: rows.map((row) => toDocumentSummary(row, threadId)) };
  }

  /** One document of the conversation's runs, with whether the employee may write it (DC-1). */
  async document(
    threadId: string,
    ownerId: string,
    documentId: string,
  ): Promise<Document> {
    const row = await this.treeDocument(threadId, ownerId, documentId);
    return toDocument(row, threadId, await this.readOnly(threadId));
  }

  /** PUT …/documents/:documentId (Flow 1): the employee's text as a new version from `expectedVersion`. */
  saveDocument(
    threadId: string,
    ownerId: string,
    documentId: string,
    body: SaveDocumentBody,
  ): Promise<Document> {
    return this.changeDocument(threadId, ownerId, documentId, (read) =>
      this.notepad.saveByEmployee(read, body.text, body.expectedVersion),
    );
  }

  /** POST …/documents/:documentId/revert (FR-04): the text of `body.version` as a new version `reverted`. */
  revertDocument(
    threadId: string,
    ownerId: string,
    documentId: string,
    body: RevertDocumentBody,
  ): Promise<Document> {
    return this.changeDocument(threadId, ownerId, documentId, (read) =>
      this.notepad.revertByEmployee(read, body),
    );
  }

  /** POST …/documents/:documentId/proposal/accept (Flow 3): the proposal's text as a new version `accepted`. */
  acceptProposal(
    threadId: string,
    ownerId: string,
    documentId: string,
    body: AcceptProposalBody,
  ): Promise<Document> {
    return this.changeDocument(threadId, ownerId, documentId, (read) =>
      this.notepad.acceptByEmployee(read, body.expectedVersion),
    );
  }

  /** POST …/documents/:documentId/proposal/reject (FR-03): the proposal is gone, the saved text stays. */
  rejectProposal(
    threadId: string,
    ownerId: string,
    documentId: string,
  ): Promise<Document> {
    return this.changeDocument(threadId, ownerId, documentId, (read) =>
      this.notepad.rejectByEmployee(read),
    );
  }

  /** GET …/documents/:documentId/versions: the document's versions, newest first, without texts (FR-04). */
  async documentVersions(
    threadId: string,
    ownerId: string,
    documentId: string,
  ): Promise<DocumentVersionsView> {
    const row = await this.treeDocument(threadId, ownerId, documentId);
    const versions = await this.documentRows.versions(row.id);
    return { versions: versions.map(toDocumentVersionSummary) };
  }

  /** GET …/documents/:documentId/versions/:version: one version with its text; a number it never had is 404. */
  async documentVersion(
    threadId: string,
    ownerId: string,
    documentId: string,
    version: string,
  ): Promise<DocumentVersion> {
    const row = await this.treeDocument(threadId, ownerId, documentId);
    const number = documentNumber(version);
    const found =
      number === undefined
        ? undefined
        : await this.documentRows.version(row.id, number);
    if (found === undefined) throw httpError('DOCUMENT_NOT_FOUND');
    return { ...toDocumentVersionSummary(found), text: found.text };
  }

  /**
   * A writing operation of the employee on a document (C3 «операция сотрудника»): the conversation, the document in
   * its tree, the read-only rule, then one transaction with the change, the live `documents` signal (Invariant 5) and
   * the document read back. 404 → 409 read-only → 409 version → 404 proposal → 400 source.
   */
  private async changeDocument(
    threadId: string,
    ownerId: string,
    documentId: string,
    change: (
      read: EmployeeRead,
    ) => Promise<EmployeeRevert | EmployeeAccept | EmployeeReject>,
  ): Promise<Document> {
    const row = await this.treeDocument(threadId, ownerId, documentId);
    if (await this.readOnly(threadId)) throw httpError('DOCUMENT_READ_ONLY');
    return this.db.transaction(async () => {
      const outcome = await change(row);
      if (outcome.kind === 'no_proposal') throw httpError('PROPOSAL_NOT_FOUND');
      if (outcome.kind === 'changed')
        throw httpError('DOCUMENT_VERSION_CONFLICT');
      if (outcome.kind === 'invalid_source')
        throw apiError(400, 'VALIDATION_FAILED', [
          'version: the current version or a version the document never had',
        ]);
      await signalConversation(this.signals, {
        ownerId,
        event: { type: 'change', data: { threadId, kind: 'documents' } },
      });
      const written = await this.documentRows.findInTree(threadId, row.id);
      if (written === undefined)
        throw new Error(`Document ${row.id} left its tree while written`);
      return toDocument(written, threadId, false);
    });
  }

  /**
   * The document of the conversation's tree. The rows are bound to the tree only, so the owner check is here; a
   * number that is not one, or of a document outside this tree, is `DOCUMENT_NOT_FOUND`.
   */
  private async treeDocument(
    threadId: string,
    ownerId: string,
    documentId: string,
  ) {
    await ownedRoot(this.conversationOps, threadId, ownerId);
    const id = documentNumber(documentId);
    const row =
      id === undefined
        ? undefined
        : await this.documentRows.findInTree(threadId, id);
    if (row === undefined) throw httpError('DOCUMENT_NOT_FOUND');
    return row;
  }

  /**
   * The read-only rule of the conversation's documents (document-coediting DC-1): a trainer's conversation while it
   * takes no message, as the view's `training.closedReason` (trainer-continue KD-1).
   */
  private async readOnly(threadId: string): Promise<boolean> {
    const training = await this.training.ofConversation(threadId);
    return (
      training !== undefined &&
      (await this.training.closedReason(training)) !== null
    );
  }
}
