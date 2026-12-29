import {
  ThreadsErrorCodeSchema,
  type Document,
  type DocumentSummary,
} from '@overture-os/contracts';
import type { EditableDocument } from '@overture-os/client';
import { isDocumentRequestError as isApiRequestError } from './document-platform';

/** The refusal of a viewer who may no longer change the document or no longer has it. */
export const isAccessLost = (cause: unknown): boolean =>
  isApiRequestError(cause) &&
  (cause.code === ThreadsErrorCodeSchema.enum.ITEM_FORBIDDEN ||
    cause.code === ThreadsErrorCodeSchema.enum.DOCUMENT_NOT_FOUND);

/** The viewer has the document's versions, its proposal and, unless it is read-only, its text to change. */
export const isEditable = (document: Document): document is EditableDocument =>
  document.access === 'owner' || document.access === 'edit';

/** The document's conversation takes no changes, so nobody writes into it. */
export const isReadOnly = (document: Document): boolean =>
  document.access === 'owner' && document.readOnly;

/** The viewer sees the comments and may leave one. */
export const takesComments = (document: Document): boolean =>
  document.access !== 'view' && !isReadOnly(document);

/**
 * The run writes the document directly: it is writing, no proposal waits and the user did not write its current
 * version; after the user's edit, what the run writes comes as a proposal.
 */
export const writingDirectly = (
  document: Pick<DocumentSummary, 'writing' | 'proposal' | 'writer'>,
): boolean =>
  document.writing && document.proposal === null && document.writer !== null;

/** More text is on its way into the document itself. */
export const isBeingWritten = (document: Document): boolean =>
  isEditable(document) ? writingDirectly(document) : document.writing;
