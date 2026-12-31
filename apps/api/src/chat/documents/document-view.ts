import {
  DocumentVersionKindSchema,
  type Document,
  type DocumentSummary,
  type DocumentVersionSummary,
} from '@overture-os/contracts';
import type { DocumentsRepository } from '@overture-os/db';
import { isFinished } from '@overture-os/runtime';

import { personName } from '../../common/person-name';
import {
  liveThreadId,
  type DocumentItem,
  type Opened,
} from '../../space/item-access';

type TreeDocumentRow = Awaited<
  ReturnType<DocumentsRepository['listInTree']>
>[number];

/**
 * A document row of the conversation's tree `rootId` as its owner reads it: `writing` while its run works; a root never
 * finishes, so its own documents — the chat agent's and an import's — are never being written.
 */
export function toDocumentSummary(
  row: TreeDocumentRow,
  rootId: string,
): DocumentSummary {
  const { proposalWriter, proposalAt, proposalBase } = row;
  return {
    id: row.id,
    agentId: row.conversationId,
    title: row.title,
    description: row.description,
    report: row.report,
    version: row.version,
    writer: row.writer,
    person: personOf(row),
    chars: row.chars,
    writing: row.conversationId !== rootId && !isFinished(row.status),
    updatedAt: row.updatedAt.toISOString(),
    // The proposal's fields are set or empty together; `afterSave` — the current version is newer than its base.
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

/**
 * The document as the viewer's access shows it: a reader and a commenter learn neither of versions nor of a proposal,
 * and only the owner learns of the conversation, while its project is not closed to him. To them `writing` means that the run writes the document directly: no
 * proposal waits and a person did not write the current version. `readOnly` — the document's conversation takes no changes.
 */
export function toDocument(
  { access, item }: Opened<DocumentItem>,
  readOnly: boolean,
): Document {
  const { agentId, version, writer, person, proposal, ...shown } =
    toDocumentSummary(item, item.rootId);

  const reader = {
    ...shown,
    text: item.text,
    owner: {
      id: item.ownerId,
      name: personName(item.ownerName, item.ownerEmail),
    },
  };

  if (access === 'view' || access === 'comment') {
    return {
      ...reader,
      access,
      writing: shown.writing && proposal === null && writer !== null,
    };
  }

  const editor = {
    ...reader,
    version,
    writer,
    person,
    proposal,
    proposalText: item.proposalText,
  };

  if (access === 'edit') return { ...editor, access };

  return {
    ...editor,
    access,
    agentId: item.rootSeen ? agentId : null,
    threadId: liveThreadId(item),
    readOnly,
  };
}

type DocumentVersionRow = NonNullable<
  Awaited<ReturnType<DocumentsRepository['version']>>
>;

export function toDocumentVersionSummary(
  row: Omit<DocumentVersionRow, 'text'>,
): DocumentVersionSummary {
  return {
    version: row.version,
    kind: DocumentVersionKindSchema.parse(row.kind),
    writer: row.writer,
    person: personOf(row),
    at: row.at.toISOString(),
    revertedFrom: row.revertedFrom,
  };
}

/** The person who made a version; null — an agent did. */
const personOf = (row: {
  readonly personName: string | null;
  readonly personEmail: string | null;
}): string | null =>
  row.personEmail === null
    ? null
    : personName(row.personName ?? '', row.personEmail);
