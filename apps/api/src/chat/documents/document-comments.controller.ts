import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
} from '@nestjs/common';

import {
  AddCommentBodySchema,
  HandCommentBodySchema,
  ReplyCommentBodySchema,
  ResolveCommentBodySchema,
  type AddCommentBody,
  type DocumentComment,
  type DocumentCommentsView,
  type HandCommentBody,
  type ReplyCommentBody,
  type ResolveCommentBody,
} from '@overture-os/contracts';

import {
  PackageErrors,
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../../common/route-logging.interceptor';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';

import { DocumentCommentsService } from './document-comments.service';

/** The comment a route wrote, in the log; the words and the quote never go there. */
const written = (comment: DocumentComment) => ({ writtenTo: comment.id });

/**
 * The comments on a document, for its owner and the holders who comment or edit. A document closed to the person is 404
 * `DOCUMENT_NOT_FOUND`, the level `view` — 403 `ITEM_FORBIDDEN`, a comment the document does not have — 404
 * `COMMENT_NOT_FOUND`.
 */
@Controller('documents/:documentId/comments')
export class DocumentCommentsController {
  constructor(private readonly comments: DocumentCommentsService) {}

  @RouteOutcome((view: DocumentCommentsView) => ({
    count: view.comments.length,
  }))
  @Get()
  list(
    @Param('documentId') documentId: string,
    @Req() req: AuthedRequest,
  ): Promise<DocumentCommentsView> {
    return this.comments.list(req.user.id, documentId);
  }

  @RouteRequest((body) =>
    validFields(AddCommentBodySchema, body, ({ text }) => ({
      chars: text.length,
    })),
  )
  @RouteOutcome(written)
  @Post()
  add(
    @Param('documentId') documentId: string,
    @Body(new ZodValidationPipe(AddCommentBodySchema)) body: AddCommentBody,
    @Req() req: AuthedRequest,
  ): Promise<DocumentComment> {
    return this.comments.add(req.user.id, documentId, body);
  }

  @RouteRequest((body) =>
    validFields(ReplyCommentBodySchema, body, ({ text }) => ({
      chars: text.length,
    })),
  )
  @RouteOutcome(written)
  @Post(':commentId/replies')
  reply(
    @Param('documentId') documentId: string,
    @Param('commentId') commentId: string,
    @Body(new ZodValidationPipe(ReplyCommentBodySchema)) body: ReplyCommentBody,
    @Req() req: AuthedRequest,
  ): Promise<DocumentComment> {
    return this.comments.reply(req.user.id, documentId, commentId, body.text);
  }

  @RouteRequest((body) =>
    validFields(ResolveCommentBodySchema, body, ({ resolved }) => ({
      resolved,
    })),
  )
  @Put(':commentId/resolved')
  resolve(
    @Param('documentId') documentId: string,
    @Param('commentId') commentId: string,
    @Body(new ZodValidationPipe(ResolveCommentBodySchema))
    body: ResolveCommentBody,
    @Req() req: AuthedRequest,
  ): Promise<DocumentComment> {
    return this.comments.resolve(
      req.user.id,
      documentId,
      commentId,
      body.resolved,
    );
  }

  /** Deletes a comment or a reply; neither its author nor the document's owner — 403 `ITEM_FORBIDDEN`. */
  @Delete(':commentId')
  @HttpCode(204)
  delete(
    @Param('documentId') documentId: string,
    @Param('commentId') commentId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.comments.delete(req.user.id, documentId, commentId);
  }

  /** Hands the comment to the agent as the owner's message in the document's conversation. */
  @PackageErrors('THREAD_NOT_FOUND')
  @Post(':commentId/hand')
  @HttpCode(200)
  hand(
    @Param('documentId') documentId: string,
    @Param('commentId') commentId: string,
    @Body(new ZodValidationPipe(HandCommentBodySchema)) body: HandCommentBody,
    @Req() req: AuthedRequest,
  ): Promise<DocumentComment> {
    return this.comments.hand(
      req.user.id,
      documentId,
      commentId,
      body.language,
      req.user.installationId,
    );
  }
}
