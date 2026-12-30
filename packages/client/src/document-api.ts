import { z } from 'zod';
import {
  ThreadDocumentsViewSchema,
  DocumentSchema,
  DocumentVersionSchema,
  DocumentVersionsViewSchema,
  type ThreadDocumentsView,
  type Document,
  type SaveDocumentBody,
  type DocumentVersion,
  type DocumentVersionsView,
  type RevertDocumentBody,
  type AcceptProposalBody,
  type RejectProposalBody,
} from '@overture-os/contracts';
import { apiRequest } from './api-request';

const documentRoute = (documentId: number): string =>
  `/api/documents/${encodeURIComponent(documentId)}`;

/** A document the viewer may edit: its owner's, or one opened to him for editing. */
const EditableDocumentSchema = z.discriminatedUnion('access', [
  DocumentSchema.options[1],
  DocumentSchema.options[2],
]);
export type EditableDocument = z.infer<typeof EditableDocumentSchema>;

export const documentApi = {
  getThreadDocuments: (threadId: string): Promise<ThreadDocumentsView> =>
    apiRequest({
      path: `/api/threads/${encodeURIComponent(threadId)}/documents`,
      schema: ThreadDocumentsViewSchema,
    }),

  getDocument: (documentId: number): Promise<Document> =>
    apiRequest({
      path: documentRoute(documentId),
      schema: DocumentSchema,
    }),

  /**
   * The user's text as a new version; 409 DOCUMENT_VERSION_CONFLICT when the current version is no longer
   * `expectedVersion`. With `expectedProposalAt` the save also removes the proposal of that time, 409 PROPOSAL_CHANGED
   * when it is another one now.
   */
  saveDocument: (
    documentId: number,
    body: SaveDocumentBody,
  ): Promise<EditableDocument> =>
    apiRequest({
      path: documentRoute(documentId),
      method: 'PUT',
      body,
      schema: EditableDocumentSchema,
    }),

  /** The document's versions, newest first, without texts. */
  getDocumentVersions: (documentId: number): Promise<DocumentVersionsView> =>
    apiRequest({
      path: `${documentRoute(documentId)}/versions`,
      schema: DocumentVersionsViewSchema,
    }),

  /** One version of the document with its text. */
  getDocumentVersion: (
    documentId: number,
    version: number,
  ): Promise<DocumentVersion> =>
    apiRequest({
      path: `${documentRoute(documentId)}/versions/${encodeURIComponent(version)}`,
      schema: DocumentVersionSchema,
    }),

  /**
   * Brings back the text of `version` as a new version; 409 DOCUMENT_VERSION_CONFLICT when the current version is no
   * longer `expectedVersion`.
   */
  revertDocument: (
    documentId: number,
    body: RevertDocumentBody,
  ): Promise<EditableDocument> =>
    apiRequest({
      path: `${documentRoute(documentId)}/revert`,
      method: 'POST',
      body,
      schema: EditableDocumentSchema,
    }),

  /**
   * Makes the proposal the user saw a new version; 404 PROPOSAL_NOT_FOUND when there is none, 409 PROPOSAL_CHANGED when
   * it is another one now, 409 DOCUMENT_VERSION_CONFLICT when the current version is no longer `expectedVersion`.
   */
  acceptDocumentProposal: (
    documentId: number,
    body: AcceptProposalBody,
  ): Promise<EditableDocument> =>
    apiRequest({
      path: `${documentRoute(documentId)}/proposal/accept`,
      method: 'POST',
      body,
      schema: EditableDocumentSchema,
    }),

  /** Removes the proposal the user saw, the saved text stays; 404 PROPOSAL_NOT_FOUND, 409 PROPOSAL_CHANGED. */
  rejectDocumentProposal: (
    documentId: number,
    body: RejectProposalBody,
  ): Promise<EditableDocument> =>
    apiRequest({
      path: `${documentRoute(documentId)}/proposal/reject`,
      method: 'POST',
      body,
      schema: EditableDocumentSchema,
    }),
};

export type DocumentApi = typeof documentApi;
