import type { Logger } from '@overture-os/common';
import {
  DOCUMENT_MAX_CHARS,
  type DocumentVersionKind,
  DocumentVersionKindSchema,
} from '@overture-os/contracts';
import { DocumentsRepository, type StoredDocumentRow } from '@overture-os/db';
import { Inject, Injectable } from '@nestjs/common';

import { AGENTS_LOGGER } from '../../agents.tokens';

const { created, changed } = DocumentVersionKindSchema.enum;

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
 * The outcome of an agent's write: the new saved text; the edit is refused (nothing written); the row was written
 * since the agent read it (nothing written).
 */
export type AgentWrite =
  | { readonly kind: 'written'; readonly text: string }
  | { readonly kind: 'refused'; readonly text: string }
  | { readonly kind: 'stale' };

/**
 * The one rule of changing a notepad document, for the agents' tools and the employee's routes (document-coediting
 * KD-1, KD-4, KD-5). The saved text changes only by a new version, and the pointer moves to it. It opens no
 * transaction: the tools call it in the step's commit, `apps/api` in its own.
 *
 * An agent's write first moves `updated_at` of the row it read; that conditional update is the staleness check
 * (KD-4) and locks the row. Only then the version is inserted and the pointer moved, so a refusal leaves nothing:
 * the step's savepoint is rolled back only when a tool throws, never on a refusal it returns.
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
    await this.addVersion(inserted.id, null, {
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
      chars: text.length,
      outcome: 'written',
    });
    return inserted;
  }

  /**
   * An agent's edit of the document it read: a new version `changed` with the agent as its author, only when the
   * row is unchanged since the read (Flow 2).
   */
  async writeByAgent(
    read: StoredDocumentRow,
    edit: DocumentEdit,
    agentId: string,
  ): Promise<AgentWrite> {
    const logged = {
      documentId: read.id,
      conversationId: read.conversationId,
      authorId: agentId,
      operation: changed,
    };
    const decision = editDocument(read.text, edit);
    if (decision.kind === 'refused') {
      this.logged({ ...logged, chars: null, outcome: 'refused' });
      return decision;
    }
    if (!(await this.rows.touch(read.id, read.updatedAt))) {
      this.logged({ ...logged, chars: null, outcome: 'stale' });
      return { kind: 'stale' };
    }
    await this.addVersion(read.id, read.version, {
      kind: changed,
      text: decision.text,
      authorId: agentId,
    });
    this.logged({
      ...logged,
      chars: decision.text.length,
      outcome: 'written',
    });
    return { kind: 'written', text: decision.text };
  }

  /**
   * Inserts version `expected + 1` and moves the pointer to it. The caller already holds the row (the touch, or the
   * insert of a new document), so a taken number or a pointer that moved elsewhere is a broken invariant.
   */
  private async addVersion(
    id: number,
    expected: number | null,
    version: {
      readonly kind: DocumentVersionKind;
      readonly text: string;
      readonly authorId: string | null;
      readonly createdAt?: Date;
    },
  ): Promise<void> {
    const next = (expected ?? 0) + 1;
    if (
      !(await this.rows.insertVersion({
        documentId: id,
        version: next,
        ...version,
      })) ||
      !(await this.rows.movePointer({ id, expected, next }))
    )
      throw new Error(
        `document ${id} did not move from version ${expected} to ${next}`,
      );
  }

  /** The log record of an operation: numbers, ids and the text's length, never the text (NFR-01). */
  private logged(record: {
    readonly documentId: number;
    readonly conversationId: string;
    readonly authorId: string | null;
    readonly operation: DocumentVersionKind;
    readonly chars: number | null;
    readonly outcome: AgentWrite['kind'];
  }): void {
    this.logger.info('document change', record);
  }
}
