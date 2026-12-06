import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import {
  AcceptProposalBodySchema,
  RevertDocumentBodySchema,
  SaveDocumentBodySchema,
  type AcceptProposalBody,
  type Document,
  type DocumentVersion,
  type DocumentVersionsView,
  type RevertDocumentBody,
  type SaveDocumentBody,
  type ThreadDocumentsView,
} from '@overture-os/contracts';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';
import { ConversationDocumentsService } from './conversation-documents.service';
import {
  RouteOutcome,
  RouteRequest,
  validFields,
  PackageErrors,
} from '../../common/route-logging.interceptor';

/**
 * The documents of a conversation's runs (design-notepad.md, document-coediting): the list, one document, its
 * versions and the employee's writes. A malformed, missing or foreign `threadId` answers 404 `THREAD_NOT_FOUND`.
 */
@PackageErrors('THREAD_NOT_FOUND')
@Controller('threads')
export class ThreadDocumentsController {
  constructor(private readonly documents: ConversationDocumentsService) {}

  @RouteOutcome((view: ThreadDocumentsView) => ({
    count: view.documents.length,
  }))
  @Get(':threadId/documents')
  list(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<ThreadDocumentsView> {
    const ownerId = req.user.id;
    return this.documents.documents(threadId, ownerId);
  }

  @RouteOutcome((document: Document) => ({
    version: document.version,
    chars: document.chars,
  }))
  @Get(':threadId/documents/:documentId')
  document(
    @Param('threadId') threadId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthedRequest,
  ): Promise<Document> {
    const ownerId = req.user.id;
    return this.documents.document(threadId, ownerId, documentId);
  }

  /** Saves the employee's text as a new version (document-coediting Flow 1); the log holds lengths, never the text. */
  @RouteRequest((body) =>
    validFields(SaveDocumentBodySchema, body, (request) => ({
      expectedVersion: request.expectedVersion,
      chars: request.text.length,
    })),
  )
  @RouteOutcome((document: Document) => ({ version: document.version }))
  @Put(':threadId/documents/:documentId')
  saveDocument(
    @Param('threadId') threadId: string,
    @Param('documentId') documentId: string,
    @Body(new ZodValidationPipe(SaveDocumentBodySchema)) body: SaveDocumentBody,
    @Req() req: AuthedRequest,
  ): Promise<Document> {
    const ownerId = req.user.id;
    return this.documents.saveDocument(threadId, ownerId, documentId, body);
  }

  /** The document's versions, newest first, without texts (FR-04). */
  @RouteOutcome((view: DocumentVersionsView) => ({
    count: view.versions.length,
  }))
  @Get(':threadId/documents/:documentId/versions')
  documentVersions(
    @Param('threadId') threadId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthedRequest,
  ): Promise<DocumentVersionsView> {
    const ownerId = req.user.id;
    return this.documents.documentVersions(threadId, ownerId, documentId);
  }

  /** One version of the document with its text. */
  @RouteOutcome((found: DocumentVersion) => ({ chars: found.text.length }))
  @Get(':threadId/documents/:documentId/versions/:version')
  documentVersion(
    @Param('threadId') threadId: string,
    @Param('documentId') documentId: string,
    @Param('version') version: string,
    @Req() req: AuthedRequest,
  ): Promise<DocumentVersion> {
    const ownerId = req.user.id;
    return this.documents.documentVersion(
      threadId,
      ownerId,
      documentId,
      version,
    );
  }

  /** Brings back the text of a version as a new version `reverted` (FR-04). */
  @RouteRequest((body) =>
    validFields(RevertDocumentBodySchema, body, (request) => ({
      revertedFrom: request.version,
      expectedVersion: request.expectedVersion,
    })),
  )
  @RouteOutcome((document: Document) => ({
    version: document.version,
    chars: document.chars,
  }))
  @Post(':threadId/documents/:documentId/revert')
  @HttpCode(200)
  revertDocument(
    @Param('threadId') threadId: string,
    @Param('documentId') documentId: string,
    @Body(new ZodValidationPipe(RevertDocumentBodySchema))
    body: RevertDocumentBody,
    @Req() req: AuthedRequest,
  ): Promise<Document> {
    const ownerId = req.user.id;
    return this.documents.revertDocument(threadId, ownerId, documentId, body);
  }

  /** Makes the proposal's text a new version `accepted` (document-coediting Flow 3). */
  @RouteRequest((body) =>
    validFields(AcceptProposalBodySchema, body, (request) => ({
      expectedVersion: request.expectedVersion,
    })),
  )
  @RouteOutcome((document: Document) => ({
    version: document.version,
    chars: document.chars,
  }))
  @Post(':threadId/documents/:documentId/proposal/accept')
  @HttpCode(200)
  acceptProposal(
    @Param('threadId') threadId: string,
    @Param('documentId') documentId: string,
    @Body(new ZodValidationPipe(AcceptProposalBodySchema))
    body: AcceptProposalBody,
    @Req() req: AuthedRequest,
  ): Promise<Document> {
    const ownerId = req.user.id;
    return this.documents.acceptProposal(threadId, ownerId, documentId, body);
  }

  /** Removes the proposal; the saved text stays (FR-03). */
  @RouteOutcome((document: Document) => ({ version: document.version }))
  @Post(':threadId/documents/:documentId/proposal/reject')
  @HttpCode(200)
  rejectProposal(
    @Param('threadId') threadId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthedRequest,
  ): Promise<Document> {
    const ownerId = req.user.id;
    return this.documents.rejectProposal(threadId, ownerId, documentId);
  }
}
