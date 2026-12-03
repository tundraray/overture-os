import type { Logger } from '@overture-os/common';
import {
  DOCUMENT_MAX_CHARS,
  type DocumentVersionKind,
  DocumentVersionKindSchema,
  type RevertDocumentBody,
} from '@overture-os/contracts';
import {
  DocumentsRepository,
  type NotepadDocumentRow,
  type StoredDocumentRow,
} from '@overture-os/db';
import { Inject, Injectable } from '@nestjs/common';

import { AGENTS_LOGGER } from '../../agents.tokens';

const { created, changed, accepted, reverted } = DocumentVersionKindSchema.enum;

/** A change of a document's text: add to its end, or replace a fragment that occurs exactly once. */
export type DocumentEdit =
  | { readonly kind: 'append'; readonly text: string }
  | { readonly kind: 'replace'; readonly old: string; readonly new: string };

type EditDecision =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'refused'; readonly text: string };

/**
 * The new text of a document after an edit, or the refusal that names why (design-notepad.md KD-2, KD-5): the
 * fragment occurs 0 or several times (non-overlapping), or the result is longer than the document limit.
 */
export function editDocument(
  current: string,
  edit: DocumentEdit,
): EditDecision {
  let text: string;
  if (edit.kind === 'append') {
    text = current + edit.text;
  } else {
    const places = current.split(edit.old).length - 1;
    if (places !== 1)
      return {
        kind: 'refused',
        text: `The fragment occurs ${places} times in the document; give a fragment that occurs exactly once.`,
      };
    const at = current.indexOf(edit.old);
    text =
      current.slice(0, at) + edit.new + current.slice(at + edit.old.length);
  }
  if (text.length > DOCUMENT_MAX_CHARS)
    return {
      kind: 'refused',
      text: `The document would have ${text.length} characters, over the limit of ${DOCUMENT_MAX_CHARS}; it now has ${current.length}. Nothing was written.`,
    };
  return { kind: 'text', text };
}

/** A new document: its conversation, what lists show, its first text and who wrote it (null — the employee). */
export type NewDocument = {
  readonly conversationId: string;
  readonly title: string;
  readonly description: string;
  readonly report: boolean;
  readonly text: string;
  readonly authorId: string | null;
  /** The times of a loaded document (history import); a new one is written now. */
  readonly at?: { readonly createdAt: Date; readonly updatedAt: Date };
};

/**
 * The outcome of an agent's write: the new saved text; the new text of the pending proposal (the employee edited the
 * document, KD-3); the edit is refused (nothing written); the row was written since the agent read it (nothing
 * written).
 */
export type AgentWrite =
  | { readonly kind: 'written'; readonly text: string }
  | { readonly kind: 'proposed'; readonly text: string }
  | { readonly kind: 'refused'; readonly text: string }
  | { readonly kind: 'stale' };

/**
 * The outcome of the employee's write: the new version; the document is no longer on the version the employee saw
 * (nothing written).
 */
export type EmployeeWrite =
  | { readonly kind: 'written'; readonly version: number }
  | { readonly kind: 'changed' };

/** The outcome of a revert: a write, or its source is the current version or a number the document never had. */
export type EmployeeRevert =
  EmployeeWrite | { readonly kind: 'invalid_source' };

/** The document has no pending proposal: it was accepted or rejected already (nothing written). */
type NoProposal = { readonly kind: 'no_proposal' };

/** The outcome of accepting the proposal: a write, or there is none. */
export type EmployeeAccept = EmployeeWrite | NoProposal;

/** The outcome of rejecting the proposal: it is gone, or there was none. */
export type EmployeeReject = { readonly kind: 'rejected' } | NoProposal;

/** What a log record calls an operation: the kind of the version it writes, or a change of the proposal only. */
type Operation = DocumentVersionKind | 'proposed' | 'rejected';

/** The document as the employee saw it: its number, conversation and current version. */
export type EmployeeRead = Pick<
  StoredDocumentRow,
  'id' | 'conversationId' | 'version'
>;

/** A new version: what it did, its whole text, its author (null — the employee). */
type NextVersion = {
  readonly kind: DocumentVersionKind;
  readonly text: string;
  readonly authorId: string | null;
  readonly revertedFrom?: number;
  readonly createdAt?: Date;
};

/**
 * The one rule of changing a notepad document, for the agents' tools and the employee's routes (document-coediting
 * KD-1, KD-4, KD-5). The saved text changes only by a new version, and the pointer moves to it. It opens no
 * transaction: the tools call it in the step's commit, `apps/api` in its own.
 *
 * An agent's write first moves `updated_at` of the row it read; that conditional update is the staleness check
 * (KD-4) and locks the row. Only then the version is inserted and the pointer moved, so a refusal leaves nothing:
 * the step's savepoint is rolled back only when a tool throws, never on a refusal it returns.
 *
 * After the employee's first edit — a version without an author (KD-2) — an agent's write lands in the pending
 * proposal on the row instead (KD-3), after the same check; the saved text and the pointer stay.
 *
 * The employee's save, revert and accept check the version the employee saw (KD-4): version `expected + 1` is
 * inserted with `ON CONFLICT DO NOTHING`, so a version taken meanwhile is `changed`, never a key error. Saved and
 * reverted versions have no author: that is the employee's edit of the document (KD-2).
 */
@Injectable()
export class NotepadDocuments {
  private readonly logger: Logger;

  constructor(
    @Inject(DocumentsRepository) private readonly rows: DocumentsRepository,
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
    await this.mustAdvance(inserted.id, null, {
      kind: created,
      text,
      authorId,
      ...(at === undefined ? {} : { createdAt: at.updatedAt }),
    });
    this.logged({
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
   * unchanged since the read (Flow 2): a new version `changed` with the agent as its author, or — once the employee
   * edited the document — the proposal's new text with the agent as its last author.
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
      this.logged({
        ...logged,
        version: null,
        chars: null,
        outcome: 'refused',
      });
      return decision;
    }
    if (!(await this.rows.touch(read.id, read.updatedAt))) {
      this.logged({ ...logged, version: null, chars: null, outcome: 'stale' });
      return { kind: 'stale' };
    }
    if (await this.rows.employeeEdited(read.id)) {
      await this.rows.propose({
        id: read.id,
        text: decision.text,
        authorId: agentId,
        base: read.version,
      });
      this.logged({
        ...logged,
        operation: 'proposed',
        version: null,
        chars: decision.text.length,
        outcome: 'proposed',
      });
      return { kind: 'proposed', text: decision.text };
    }
    await this.mustAdvance(read.id, read.version, {
      kind: changed,
      text: decision.text,
      authorId: agentId,
    });
    this.logged({
      ...logged,
      version: read.version + 1,
      chars: decision.text.length,
      outcome: 'written',
    });
    return { kind: 'written', text: decision.text };
  }

  /** The employee's text as a new version `changed`, only from `expectedVersion` (Flow 1). */
  saveByEmployee(
    read: EmployeeRead,
    text: string,
    expectedVersion: number,
  ): Promise<EmployeeWrite> {
    return this.writeByEmployee(read, expectedVersion, {
      kind: changed,
      text,
      authorId: null,
    });
  }

  /** The text of `body.version` back as a new version `reverted`, only from `body.expectedVersion` (FR-04). */
  async revertByEmployee(
    read: EmployeeRead,
    body: RevertDocumentBody,
  ): Promise<EmployeeRevert> {
    if (read.version !== body.expectedVersion)
      return this.refused(read, reverted, 'changed');
    const source = await this.rows.version(read.id, body.version);
    if (source === undefined || source.version === body.expectedVersion)
      return this.refused(read, reverted, 'invalid_source');
    return this.writeByEmployee(read, body.expectedVersion, {
      kind: reverted,
      text: source.text,
      authorId: null,
      revertedFrom: source.version,
    });
  }

  /**
   * The proposal's text as a new version `accepted` by its last author, only from `expectedVersion`; the proposal is
   * then empty (Flow 3). It is taken as it lies at the request (DD, Part «Out of scope»).
   */
  async acceptByEmployee(
    read: EmployeeRead,
    expectedVersion: number,
  ): Promise<EmployeeAccept> {
    const proposal = await this.rows.proposal(read.id);
    if (proposal === undefined)
      return this.refused(read, accepted, 'no_proposal');
    const write = await this.writeByEmployee(read, expectedVersion, {
      kind: accepted,
      text: proposal.text,
      authorId: proposal.authorId,
    });
    if (write.kind === 'written' && !(await this.rows.clearProposal(read.id)))
      throw new Error(`document ${read.id} proposal vanished while accepted`);
    return write;
  }

  /** Empties the proposal without a version; the saved text stays (FR-03). */
  async rejectByEmployee(read: EmployeeRead): Promise<EmployeeReject> {
    if (!(await this.rows.clearProposal(read.id)))
      return this.refused(read, 'rejected', 'no_proposal');
    this.logged({
      documentId: read.id,
      conversationId: read.conversationId,
      authorId: null,
      operation: 'rejected',
      version: null,
      chars: null,
      outcome: 'rejected',
    });
    return { kind: 'rejected' };
  }

  /** A version of the employee from `expected`, then `updated_at`; a version seen that is not current is `changed`. */
  private async writeByEmployee(
    read: EmployeeRead,
    expected: number,
    next: NextVersion,
  ): Promise<EmployeeWrite> {
    if (
      read.version !== expected ||
      !(await this.advance(read.id, expected, next))
    )
      return this.refused(read, next.kind, 'changed');
    await this.rows.markChanged(read.id);
    this.logged({
      documentId: read.id,
      conversationId: read.conversationId,
      authorId: next.authorId,
      operation: next.kind,
      version: expected + 1,
      chars: next.text.length,
      outcome: 'written',
    });
    return { kind: 'written', version: expected + 1 };
  }

  /** The employee's operation refused with nothing written, and its log record. */
  private refused<Outcome extends 'changed' | 'invalid_source' | 'no_proposal'>(
    read: EmployeeRead,
    operation: Operation,
    outcome: Outcome,
  ): { readonly kind: Outcome } {
    this.logged({
      documentId: read.id,
      conversationId: read.conversationId,
      authorId: null,
      operation,
      version: null,
      chars: null,
      outcome,
    });
    return { kind: outcome };
  }

  /**
   * Inserts version `expected + 1` and moves the pointer to it; false when the number is taken. A pointer that does
   * not move from `expected` after the insert is a broken invariant.
   */
  private async advance(
    id: number,
    expected: number | null,
    version: NextVersion,
  ): Promise<boolean> {
    const next = (expected ?? 0) + 1;
    if (
      !(await this.rows.insertVersion({
        documentId: id,
        version: next,
        ...version,
      }))
    )
      return false;
    if (!(await this.rows.movePointer({ id, expected, next })))
      throw new Error(
        `document ${id} pointer did not move from version ${expected} to ${next}`,
      );
    return true;
  }

  /**
   * {@link advance} where the caller already holds the row (the touch, or the insert of a new document), so a taken
   * number is a broken invariant too.
   */
  private async mustAdvance(
    id: number,
    expected: number | null,
    version: NextVersion,
  ): Promise<void> {
    if (!(await this.advance(id, expected, version)))
      throw new Error(`document ${id} version ${(expected ?? 0) + 1} is taken`);
  }

  /** The log record of an operation: numbers, ids and the text's length, never the text (NFR-01). */
  private logged(record: {
    readonly documentId: number;
    readonly conversationId: string;
    readonly authorId: string | null;
    readonly operation: Operation;
    /** The version written; null — none was. */
    readonly version: number | null;
    readonly chars: number | null;
    readonly outcome:
      | AgentWrite['kind']
      | EmployeeRevert['kind']
      | EmployeeAccept['kind']
      | EmployeeReject['kind'];
  }): void {
    this.logger.info('document change', record);
  }
}
