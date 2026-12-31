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
  RejectProposalBodySchema,
  RevertDocumentBodySchema,
  SaveDocumentBodySchema,
  type AcceptProposalBody,
  type Document,
  type DocumentVersion,
  type DocumentVersionsView,
  type RejectProposalBody,
  type RevertDocumentBody,
  type SaveDocumentBody,
} from '@overture-os/contracts';

import {
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../../common/route-logging.interceptor';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';

import { DocumentsService } from './documents.service';

/** A document in the log: the viewer's access and the length of its text, never the text. */
const shownFields = (document: Document) => ({
  access: document.access,
  chars: document.chars,
});

/**
 * One document at its own address, for its owner and its holders. A missing, a closed and a malformed `documentId`
 * answer alike, 404 `DOCUMENT_NOT_FOUND`; an action above the viewer's level is 403 `ITEM_FORBIDDEN`.
 */
@Controller('documents/:documentId')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @RouteOutcome(shownFields)
  @Get()
  document(
    @Param('documentId') documentId: string,
    @Req() req: AuthedRequest,
  ): Promise<Document> {
    return this.documents.document(req.user.id, documentId);
  }

  /** Saves the person's text as a new version. */
  @RouteRequest((body) =>
    validFields(SaveDocumentBodySchema, body, (request) => ({
      expectedVersion: request.expectedVersion,
      expectedProposalAt: request.expectedProposalAt,
      chars: request.text.length,
    })),
  )
  @RouteOutcome(shownFields)
  @Put()
  save(
    @Param('documentId') documentId: string,
    @Body(new ZodValidationPipe(SaveDocumentBodySchema)) body: SaveDocumentBody,
    @Req() req: AuthedRequest,
  ): Promise<Document> {
    return this.documents.save(req.user.id, documentId, body);
  }

  /** The document's versions, newest first, without texts. */
  @RouteOutcome((view: DocumentVersionsView) => ({
    count: view.versions.length,
  }))
  @Get('versions')
  versions(
    @Param('documentId') documentId: string,
    @Req() req: AuthedRequest,
  ): Promise<DocumentVersionsView> {
    return this.documents.versions(req.user.id, documentId);
  }

  @RouteOutcome((found: DocumentVersion) => ({ chars: found.text.length }))
  @Get('versions/:version')
  version(
    @Param('documentId') documentId: string,
    @Param('version') version: string,
    @Req() req: AuthedRequest,
  ): Promise<DocumentVersion> {
    return this.documents.version(req.user.id, documentId, version);
  }

  /** Brings back the text of a version as a new version `reverted`. */
  @RouteRequest((body) =>
    validFields(RevertDocumentBodySchema, body, (request) => ({
      revertedFrom: request.version,
      expectedVersion: request.expectedVersion,
    })),
  )
  @RouteOutcome(shownFields)
  @Post('revert')
  @HttpCode(200)
  revert(
    @Param('documentId') documentId: string,
    @Body(new ZodValidationPipe(RevertDocumentBodySchema))
    body: RevertDocumentBody,
    @Req() req: AuthedRequest,
  ): Promise<Document> {
    return this.documents.revert(req.user.id, documentId, body);
  }

  /** Makes the text of the proposal the person saw a new version `accepted`. */
  @RouteRequest((body) =>
    validFields(AcceptProposalBodySchema, body, (request) => ({ ...request })),
  )
  @RouteOutcome(shownFields)
  @Post('proposal/accept')
  @HttpCode(200)
  acceptProposal(
    @Param('documentId') documentId: string,
    @Body(new ZodValidationPipe(AcceptProposalBodySchema))
    body: AcceptProposalBody,
    @Req() req: AuthedRequest,
  ): Promise<Document> {
    return this.documents.acceptProposal(req.user.id, documentId, body);
  }

  /** Removes the proposal the person saw; the saved text stays. */
  @RouteRequest((body) =>
    validFields(RejectProposalBodySchema, body, (request) => ({ ...request })),
  )
  @RouteOutcome(shownFields)
  @Post('proposal/reject')
  @HttpCode(200)
  rejectProposal(
    @Param('documentId') documentId: string,
    @Body(new ZodValidationPipe(RejectProposalBodySchema))
    body: RejectProposalBody,
    @Req() req: AuthedRequest,
  ): Promise<Document> {
    return this.documents.rejectProposal(req.user.id, documentId, body);
  }
}
