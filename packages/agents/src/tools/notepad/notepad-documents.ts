import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import {
  DocumentVersionKindSchema,
  type AcceptProposalBody,
  type DocumentVersionKind,
  type RejectProposalBody,
  type RevertDocumentBody,
  type SaveDocumentBody,
} from '@overture-os/contracts';
import {
  DocumentsRepository,
  SharesRepository,
  type NotepadDocumentRow,
  type StoredDocumentRow,
} from '@overture-os/db';

import { AGENTS_LOGGER } from '../../agents.tokens';

import { editDocument, type DocumentEdit } from './edit-document';

const { created, changed, accepted, reverted } = DocumentVersionKindSchema.enum;

/** A new document: its conversation, what lists show, its first text and the agent that wrote it. */
export type NewDocument = {
  readonly conversationId: string;
  readonly title: string;
  readonly description: string;
  readonly report: boolean;
  readonly text: string;
  readonly authorId: string;
  /** The times of a loaded document (history import); a new one is written now. */
  readonly at?: { readonly createdAt: Date; readonly updatedAt: Date };
};

/**
 * The outcome of an agent's write: the new saved text; the new text of the pending proposal; the edit is refused
 * (nothing written); the row was written since the agent read it (nothing written).
 */
export type AgentWrite =
  | { readonly kind: 'written'; readonly text: string }
  | { readonly kind: 'proposed'; readonly text: string }
  | { readonly kind: 'refused'; readonly text: string }
  | { readonly kind: 'stale' };

/**
 * The outcome of the user's write: the new version; the document is no longer on the version the user saw
 * (nothing written).
 */
export type UserWrite =
  | { readonly kind: 'written'; readonly version: number }
  | { readonly kind: 'changed' };

/** The outcome of a revert: a write, or its source is the current version or a number the document never had. */
export type UserRevert = UserWrite | { readonly kind: 'invalid_source' };

/**
 * The proposal is not the one the user saw (nothing written): it was accepted or rejected already, or an agent changed
 * it since.
 */
type ProposalRefusal = { readonly kind: 'no_proposal' | 'proposal_changed' };

/** The outcome of accepting the proposal, or of a save that removes it: a write, or a refusal. */
export type UserAccept = UserWrite | ProposalRefusal;

/** The outcome of rejecting the proposal: it is gone, or a refusal. */
export type UserReject = { readonly kind: 'rejected' } | ProposalRefusal;

/** The pending proposal as a write reads it. */
type PendingProposal = NonNullable<
  Awaited<ReturnType<DocumentsRepository['proposal']>>
>;

/** What a log record calls an operation: the kind of the version it writes, or a change of the proposal only. */
type Operation = DocumentVersionKind | 'proposed' | 'rejected';

/** The document as the user saw it — its number, conversation and current version — and that user. */
export type UserRead = Pick<
  StoredDocumentRow,
  'id' | 'conversationId' | 'version'
> & { readonly userId: string };

/**
 * A new version: what it did, its whole text, the agent that wrote the text (null — the person did) and the person who
 * saved, reverted or accepted it (null — the agent wrote it itself).
 */
type NextVersion = {
  readonly kind: DocumentVersionKind;
  readonly text: string;
  readonly authorId: string | null;
  readonly userId: string | null;
  readonly revertedFrom?: number;
  readonly createdAt?: Date;
};

/**
 * The one rule of changing a notepad document, for the agents' tools and the user's routes (document-coediting
 * KD-1, KD-4, KD-5). The saved text changes only by a new version, and the pointer moves to it. It opens no
 * transaction: the tools call it in the step's commit, `apps/api` in its own.
 *
 * An agent's write first moves `updated_at` of the row it read; that conditional update is the staleness check
 * (KD-4) and locks the row. Only then the version is inserted and the pointer moved, so a refusal leaves nothing:
 * the step's savepoint is rolled back only when a tool throws, never on a refusal it returns.
 *
 * An agent's write lands in the pending proposal on the row instead, after the same check, when a person has edited
 * the document (a version without an author), when it is open to anyone but its owner, or while a proposal waits; the
 * saved text and the pointer stay.
 *
 * The user's save, revert and accept first move `updated_at` only while the current version is the one the
 * user saw (KD-4): that one conditional update checks and locks the row, so a version taken meanwhile is
 * `changed`, and whatever is read next (the proposal, the source version) is read under the lock. `apps/api` rolls
 * back a refusal. Each of their versions names the user; saved and reverted ones have no author: that is the user's
 * edit of the document (KD-2).
 */
@Injectable()
export class NotepadDocuments {
  private readonly logger: Logger;

  constructor(
    @Inject(DocumentsRepository) private readonly rows: DocumentsRepository,
    @Inject(SharesRepository)
    private readonly shares: Pick<SharesRepository, 'holders'>,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.documents' });
  }

  /** A saved document with version 1 `created` by its creator (AC-02.6). */
  async create(
    document: NewDocument,
  ): Promise<{ readonly id: number; readonly title: string }> {
    const { text, authorId, at, ...row } = document;
    const inserted = await this.rows.insert({ ...row, ...at });
    await this.advance(inserted.id, null, {
      kind: created,
      text,
      authorId,
      userId: null,
      ...(at === undefined ? {} : { createdAt: at.updatedAt }),
    });
    this.logger.info('document change', {
      documentId: inserted.id,
      conversationId: document.conversationId,
      authorId,
      operation: created,
      version: 1,
      chars: text.length,
      outcome: 'written',
    });
    return inserted;
  }

  /**
   * An agent's edit of the document it read, applied over the proposal when there is one, only when the row is
   * unchanged since the read (Flow 2): a new version `changed` with the agent as its author, or — when the change
   * waits for a decision — the proposal's new text with the agent as its last author.
   */
  async writeByAgent(
    read: NotepadDocumentRow,
    edit: DocumentEdit,
    agentId: string,
  ): Promise<AgentWrite> {
    const logged = {
      documentId: read.id,
      conversationId: read.conversationId,
      authorId: agentId,
      operation: changed,
    };
    const decision = editDocument(read.proposalText ?? read.text, edit);
    if (decision.kind === 'refused') {
      this.logger.info('document change', {
        ...logged,
        version: null,
        chars: null,
        outcome: 'refused',
      });
      return decision;
    }
    if (!(await this.rows.touch(read.id, read.updatedAt))) {
      this.logger.info('document change', {
        ...logged,
        version: null,
        chars: null,
        outcome: 'stale',
      });
      return { kind: 'stale' };
    }
    if (await this.waitsForDecision(read)) {
      await this.rows.propose({
        id: read.id,
        text: decision.text,
        authorId: agentId,
        base: read.version,
      });
      this.logger.info('document change', {
        ...logged,
        operation: 'proposed',
        version: null,
        chars: decision.text.length,
        outcome: 'proposed',
      });
      return { kind: 'proposed', text: decision.text };
    }
    await this.advance(read.id, read.version, {
      kind: changed,
      text: decision.text,
      authorId: agentId,
      userId: null,
    });
    this.logger.info('document change', {
      ...logged,
      version: read.version + 1,
      chars: decision.text.length,
      outcome: 'written',
    });
    return { kind: 'written', text: decision.text };
  }

  /** Whether an agent's change of the document waits as a proposal: people already see or edited its text, or a proposal waits. */
  private async waitsForDecision(read: NotepadDocumentRow): Promise<boolean> {
    return (
      read.proposalText !== null ||
      (await this.rows.userEdited(read.id)) ||
      (await this.shares.holders({ documentId: read.id })).length > 0
    );
  }

  /**
   * The user's text as a new version `changed`, only from `body.expectedVersion`; with `body.expectedProposalAt` it
   * also removes that proposal, whose chosen changes the text already holds.
   */
  async saveByUser(
    read: UserRead,
    body: SaveDocumentBody,
  ): Promise<UserAccept> {
    if (!(await this.rows.touchAtVersion(read.id, body.expectedVersion)))
      return this.refused(read, changed, 'changed');
    const version: NextVersion = {
      kind: changed,
      text: body.text,
      authorId: null,
      userId: read.userId,
    };
    if (body.expectedProposalAt === undefined)
      return this.writeByUser(read, body.expectedVersion, version);
    const seen = await this.seenProposal(read, body.expectedProposalAt);
    if (seen.kind !== 'seen') return this.refused(read, changed, seen.kind);
    const write = await this.writeByUser(read, body.expectedVersion, version);
    await this.rows.clearProposal(read.id, seen.proposal.at);
    return write;
  }

  /** The text of `body.version` back as a new version `reverted`, only from `body.expectedVersion` (FR-04). */
  async revertByUser(
    read: UserRead,
    body: RevertDocumentBody,
  ): Promise<UserRevert> {
    if (!(await this.rows.touchAtVersion(read.id, body.expectedVersion)))
      return this.refused(read, reverted, 'changed');
    const source = await this.rows.version(read.id, body.version);
    if (source === undefined || source.version === body.expectedVersion)
      return this.refused(read, reverted, 'invalid_source');
    return this.writeByUser(read, body.expectedVersion, {
      kind: reverted,
      text: source.text,
      authorId: null,
      userId: read.userId,
      revertedFrom: source.version,
    });
  }

  /**
   * The proposal's text as a new version `accepted` by its last author, only from `body.expectedVersion` and only the
   * proposal last changed at `body.expectedProposalAt`; the proposal is then empty (Flow 3).
   */
  async acceptByUser(
    read: UserRead,
    body: AcceptProposalBody,
  ): Promise<UserAccept> {
    if (!(await this.rows.touchAtVersion(read.id, body.expectedVersion)))
      return this.refused(read, accepted, 'changed');
    const seen = await this.seenProposal(read, body.expectedProposalAt);
    if (seen.kind !== 'seen') return this.refused(read, accepted, seen.kind);
    const { proposal } = seen;
    const write = await this.writeByUser(read, body.expectedVersion, {
      kind: accepted,
      text: proposal.text,
      authorId: proposal.authorId,
      userId: read.userId,
    });
    await this.rows.clearProposal(read.id, proposal.at);
    return write;
  }

  /**
   * Empties the proposal last changed at `expectedProposalAt` without a version; the saved text stays (FR-03). The
   * conditional update checks and locks together, so a parallel accept or an agent's new change refuses it.
   */
  async rejectByUser(
    read: UserRead,
    { expectedProposalAt }: RejectProposalBody,
  ): Promise<UserReject> {
    if (!(await this.rows.clearProposal(read.id, new Date(expectedProposalAt))))
      return this.refused(
        read,
        'rejected',
        (await this.rows.proposal(read.id)) === undefined
          ? 'no_proposal'
          : 'proposal_changed',
      );
    this.logger.info('document change', {
      documentId: read.id,
      conversationId: read.conversationId,
      authorId: null,
      userId: read.userId,
      operation: 'rejected',
      version: null,
      chars: null,
      outcome: 'rejected',
    });
    return { kind: 'rejected' };
  }

  /** The pending proposal when it is still the one the user saw; the caller holds the row. */
  private async seenProposal(
    read: UserRead,
    expectedAt: string,
  ): Promise<
    | { readonly kind: 'seen'; readonly proposal: PendingProposal }
    | ProposalRefusal
  > {
    const proposal = await this.rows.proposal(read.id);
    if (proposal === undefined) return { kind: 'no_proposal' };
    return proposal.at.getTime() === Date.parse(expectedAt)
      ? { kind: 'seen', proposal }
      : { kind: 'proposal_changed' };
  }

  /** A version of the user from `expected`; the caller already locked the row at it. */
  private async writeByUser(
    read: UserRead,
    expected: number,
    next: NextVersion,
  ): Promise<UserWrite> {
    await this.advance(read.id, expected, next);
    this.logger.info('document change', {
      documentId: read.id,
      conversationId: read.conversationId,
      authorId: next.authorId,
      userId: read.userId,
      operation: next.kind,
      version: expected + 1,
      chars: next.text.length,
      outcome: 'written',
    });
    return { kind: 'written', version: expected + 1 };
  }

  /** The user's operation refused with nothing written, and its log record. */
  private refused<
    Outcome extends 'changed' | 'invalid_source' | ProposalRefusal['kind'],
  >(
    read: UserRead,
    operation: Operation,
    outcome: Outcome,
  ): { readonly kind: Outcome } {
    this.logger.info('document change', {
      documentId: read.id,
      conversationId: read.conversationId,
      authorId: null,
      userId: read.userId,
      operation,
      version: null,
      chars: null,
      outcome,
    });
    return { kind: outcome };
  }

  /**
   * Inserts version `expected + 1` and moves the pointer to it. The caller already holds the row (a conditional
   * update, or the insert of a new document), so a pointer that does not move from `expected` is a broken invariant.
   */
  private async advance(
    id: number,
    expected: number | null,
    version: NextVersion,
  ): Promise<void> {
    const next = (expected ?? 0) + 1;
    await this.rows.insertVersion({
      documentId: id,
      version: next,
      ...version,
    });
    if (!(await this.rows.movePointer({ id, expected, next })))
      throw new Error(
        `document ${id} pointer did not move from version ${expected} to ${next}`,
      );
  }
}
