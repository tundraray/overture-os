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
import type { ChatRequest } from './chat-api';

const documentRoute = (documentId: number): string =>
  `/api/documents/${encodeURIComponent(documentId)}`;

/** A document the viewer may edit: its owner's, or one opened to him for editing. */
const EditableDocumentSchema = z.discriminatedUnion('access', [
  DocumentSchema.options[1],
  DocumentSchema.options[2],
]);
export type EditableDocument = z.infer<typeof EditableDocumentSchema>;

export function createDocumentApi(apiRequest: ChatRequest) {
  async function getThreadDocuments(
    threadId: string,
  ): Promise<ThreadDocumentsView> {
    return apiRequest({
      path: `/api/threads/${encodeURIComponent(threadId)}/documents`,
      schema: ThreadDocumentsViewSchema,
    });
  }

  async function getDocument(documentId: number): Promise<Document> {
    return apiRequest({
      path: documentRoute(documentId),
      schema: DocumentSchema,
    });
  }

  /**
   * The user's text as a new version; 409 DOCUMENT_VERSION_CONFLICT when the current version is no longer
   * `expectedVersion`. With `expectedProposalAt` the save also removes the proposal of that time, 409 PROPOSAL_CHANGED
   * when it is another one now.
   */
  async function saveDocument(
    documentId: number,
    body: SaveDocumentBody,
  ): Promise<EditableDocument> {
    return apiRequest({
      path: documentRoute(documentId),
      method: 'PUT',
      body,
      schema: EditableDocumentSchema,
    });
  }

  /** The document's versions, newest first, without texts. */
  async function getDocumentVersions(
    documentId: number,
  ): Promise<DocumentVersionsView> {
    return apiRequest({
      path: `${documentRoute(documentId)}/versions`,
      schema: DocumentVersionsViewSchema,
    });
  }

  /** One version of the document with its text. */
  async function getDocumentVersion(
    documentId: number,
    version: number,
  ): Promise<DocumentVersion> {
    return apiRequest({
      path: `${documentRoute(documentId)}/versions/${encodeURIComponent(version)}`,
      schema: DocumentVersionSchema,
    });
  }

  /**
   * Brings back the text of `version` as a new version; 409 DOCUMENT_VERSION_CONFLICT when the current version is no
   * longer `expectedVersion`.
   */
  async function revertDocument(
    documentId: number,
    body: RevertDocumentBody,
  ): Promise<EditableDocument> {
    return apiRequest({
      path: `${documentRoute(documentId)}/revert`,
      method: 'POST',
      body,
      schema: EditableDocumentSchema,
    });
  }

  /**
   * Makes the proposal the user saw a new version; 404 PROPOSAL_NOT_FOUND when there is none, 409 PROPOSAL_CHANGED when
   * it is another one now, 409 DOCUMENT_VERSION_CONFLICT when the current version is no longer `expectedVersion`.
   */
  async function acceptDocumentProposal(
    documentId: number,
    body: AcceptProposalBody,
  ): Promise<EditableDocument> {
    return apiRequest({
      path: `${documentRoute(documentId)}/proposal/accept`,
      method: 'POST',
      body,
      schema: EditableDocumentSchema,
    });
  }

  /** Removes the proposal the user saw, the saved text stays; 404 PROPOSAL_NOT_FOUND, 409 PROPOSAL_CHANGED. */
  async function rejectDocumentProposal(
    documentId: number,
    body: RejectProposalBody,
  ): Promise<EditableDocument> {
    return apiRequest({
      path: `${documentRoute(documentId)}/proposal/reject`,
      method: 'POST',
      body,
      schema: EditableDocumentSchema,
    });
  }
  return {
    getThreadDocuments,
    getDocument,
    saveDocument,
    getDocumentVersions,
    getDocumentVersion,
    revertDocument,
    acceptDocumentProposal,
    rejectDocumentProposal,
  };
}

export type DocumentApi = ReturnType<typeof createDocumentApi>;
