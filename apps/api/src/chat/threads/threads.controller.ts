import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { downloadMediaType } from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import type { Response } from 'express';
import { loggedRoute } from '../../common/logged-route';
import {
  AcceptProposalBodySchema,
  ForkRequestSchema,
  HistoryQuerySchema,
  ImportTitleSuffixSchema,
  MAX_FILE_MB_MAX,
  MarkSeenRequestSchema,
  ModelChoiceSchema,
  RenameThreadRequestSchema,
  RevertDocumentBodySchema,
  SaveDocumentBodySchema,
  SendThreadMessageRequestSchema,
  ThreadArchivedRequestSchema,
  ThreadListQuerySchema,
  ThreadNotificationLevelRequestSchema,
  ThreadPlaceRequestSchema,
  type AcceptProposalBody,
  type AgentNode,
  type ConversationView,
  type Document,
  type DocumentVersion,
  type DocumentVersionsView,
  type ForkRequest,
  type HistoryQuery,
  type InterruptResponse,
  type MarkSeenRequest,
  type ModelChoice,
  type RenameThreadRequest,
  type RevertDocumentBody,
  type SaveDocumentBody,
  type SendMessageResponse,
  type SendThreadMessageRequest,
  type ThreadArchivedRequest,
  type ThreadDocumentsView,
  type ThreadFilesResponse,
  type ThreadForksResponse,
  type ThreadListQuery,
  type ThreadListResponse,
  type ThreadNotificationLevelRequest,
  type ThreadOutlineResponse,
  type ThreadPlaceRequest,
  type ThreadSummary,
} from '@overture-os/contracts';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';
import { chatRoute, type Command, httpError } from '../chat.errors';
import { receiveForm } from '../receive-form';
import { PromptsService } from '../prompts/prompts.service';
import { ConversationsService } from './conversations.service';
import { TitleService } from './title.service';

/**
 * `Content-Disposition` of a download: always an attachment, the name in UTF-8 (RFC 6266) with an ASCII fallback for
 * old clients, so an uploaded HTML never opens as a page of the product's address (binary-route.md).
 */
function attachment(name: string): string {
  const fallback = name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * The conversation routes (design-chat.md, Contract Definitions): the former list, create, read, rename
 * and delete, plus the conversation view, its agent tree, the documents of its runs, send (with a record
 * chip), the model choice, retry, interrupt and the star of a message. Every
 * command is logged once with its route, ids, outcome and duration; a malformed, missing or foreign
 * `threadId` answers the same 404 `THREAD_NOT_FOUND`. The employee is always the session's (ADR-0012).
 */
@Controller('threads')
export class ThreadsController {
  private readonly logger: Logger;

  constructor(
    private readonly conversations: ConversationsService,
    private readonly prompts: PromptsService,
    private readonly titles: TitleService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.threads' });
  }

  @Get()
  list(
    @Query(new ZodValidationPipe(ThreadListQuerySchema)) query: ThreadListQuery,
    @Req() req: AuthedRequest,
  ): Promise<ThreadListResponse> {
    const ownerId = req.user.id;
    return this.run({
      route: 'GET /threads',
      fields: { ownerId },
      work: () => this.conversations.list(ownerId, query.cursor),
      outcomeOf: (page) => ({
        count: page.threads.length,
        pinned: page.pinned?.length ?? null,
        sections: page.sections?.length ?? null,
      }),
    });
  }

  /** The request body is not read. Only an id is handed out: the conversation appears with its first message. */
  @Post()
  @HttpCode(201)
  create(@Req() req: AuthedRequest): Promise<ThreadSummary> {
    const ownerId = req.user.id;
    return this.run({
      route: 'POST /threads',
      fields: { ownerId },
      work: () => Promise.resolve(this.conversations.create()),
      outcomeOf: (thread) => ({ threadId: thread.id }),
    });
  }

  /**
   * The export file of the body into a new conversation (history-organisation Flow 4): a `multipart/form-data` body of
   * the part `file` up to `MAX_FILE_MB_MAX` (413 FILE_TOO_LARGE before any parse) and the field `titleSuffix`; anything
   * else is 400 VALIDATION_FAILED. The log holds the size and the counts, never the file's text.
   */
  @Post('import')
  @HttpCode(201)
  importConversation(
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ThreadSummary> {
    const ownerId = req.user.id;
    return this.run({
      route: 'POST /threads/import',
      fields: { ownerId },
      work: async () => {
        const form = await receiveForm(
          req,
          res,
          { maxFileMb: MAX_FILE_MB_MAX, fields: 1 },
          this.logger,
        );
        const titleSuffix = ImportTitleSuffixSchema.safeParse(
          form.fields.titleSuffix,
        );
        if (!titleSuffix.success) throw httpError('VALIDATION_FAILED');
        const { thread, ...counts } =
          await this.conversations.importConversation(
            ownerId,
            form.file.buffer,
            titleSuffix.data,
          );
        return { thread, bytes: form.file.size, ...counts };
      },
      outcomeOf: ({ thread, bytes, entries, documents, files }) => ({
        threadId: thread.id,
        bytes,
        entries,
        documents,
        files,
      }),
    }).then(({ thread }) => thread);
  }

  @Get(':threadId')
  get(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<ThreadSummary> {
    const ownerId = req.user.id;
    return this.run({
      route: 'GET /threads/:threadId',
      fields: { ownerId, threadId },
      work: () => this.conversations.get(threadId, ownerId),
    });
  }

  @Get(':threadId/history')
  history(
    @Param('threadId') threadId: string,
    @Query(new ZodValidationPipe(HistoryQuerySchema)) query: HistoryQuery,
    @Req() req: AuthedRequest,
  ): Promise<ConversationView> {
    const ownerId = req.user.id;
    return this.run({
      route: 'GET /threads/:threadId/history',
      fields: { ownerId, threadId },
      work: () => this.conversations.view(threadId, ownerId, query),
      outcomeOf: (view) => ({
        chatStatus: view.chat.status,
        entries: view.entries.length,
        hasOlder: view.hasOlder,
      }),
    });
  }

  @Get(':threadId/agents')
  agents(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<AgentNode[]> {
    const ownerId = req.user.id;
    return this.run({
      route: 'GET /threads/:threadId/agents',
      fields: { ownerId, threadId },
      work: () => this.conversations.agentsTree(threadId, ownerId),
      outcomeOf: (nodes) => ({ count: nodes.length }),
    });
  }

  @Get(':threadId/documents')
  documents(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<ThreadDocumentsView> {
    const ownerId = req.user.id;
    return this.run({
      route: 'GET /threads/:threadId/documents',
      fields: { ownerId, threadId },
      work: () => this.conversations.documents(threadId, ownerId),
      outcomeOf: (view) => ({ count: view.documents.length }),
    });
  }

  @Get(':threadId/documents/:documentId')
  document(
    @Param('threadId') threadId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthedRequest,
  ): Promise<Document> {
    const ownerId = req.user.id;
    return this.run({
      route: 'GET /threads/:threadId/documents/:documentId',
      fields: { ownerId, threadId, documentId },
      work: () => this.conversations.document(threadId, ownerId, documentId),
      outcomeOf: (document) => ({
        version: document.version,
        chars: document.chars,
      }),
    });
  }

  /** Saves the employee's text as a new version (document-coediting Flow 1); the log holds lengths, never the text. */
  @Put(':threadId/documents/:documentId')
  saveDocument(
    @Param('threadId') threadId: string,
    @Param('documentId') documentId: string,
    @Body(new ZodValidationPipe(SaveDocumentBodySchema)) body: SaveDocumentBody,
    @Req() req: AuthedRequest,
  ): Promise<Document> {
    const ownerId = req.user.id;
    return this.run({
      route: 'PUT /threads/:threadId/documents/:documentId',
      fields: {
        ownerId,
        threadId,
        documentId,
        expectedVersion: body.expectedVersion,
        chars: body.text.length,
      },
      work: () =>
        this.conversations.saveDocument(threadId, ownerId, documentId, body),
      outcomeOf: (document) => ({ version: document.version }),
    });
  }

  /** The document's versions, newest first, without texts (FR-04). */
  @Get(':threadId/documents/:documentId/versions')
  documentVersions(
    @Param('threadId') threadId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthedRequest,
  ): Promise<DocumentVersionsView> {
    const ownerId = req.user.id;
    return this.run({
      route: 'GET /threads/:threadId/documents/:documentId/versions',
      fields: { ownerId, threadId, documentId },
      work: () =>
        this.conversations.documentVersions(threadId, ownerId, documentId),
      outcomeOf: (view) => ({ count: view.versions.length }),
    });
  }

  /** One version of the document with its text. */
  @Get(':threadId/documents/:documentId/versions/:version')
  documentVersion(
    @Param('threadId') threadId: string,
    @Param('documentId') documentId: string,
    @Param('version') version: string,
    @Req() req: AuthedRequest,
  ): Promise<DocumentVersion> {
    const ownerId = req.user.id;
    return this.run({
      route: 'GET /threads/:threadId/documents/:documentId/versions/:version',
      fields: { ownerId, threadId, documentId, version },
      work: () =>
        this.conversations.documentVersion(
          threadId,
          ownerId,
          documentId,
          version,
        ),
      outcomeOf: (found) => ({ chars: found.text.length }),
    });
  }

  /** Brings back the text of a version as a new version `reverted` (FR-04). */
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
    return this.run({
      route: 'POST /threads/:threadId/documents/:documentId/revert',
      fields: {
        ownerId,
        threadId,
        documentId,
        revertedFrom: body.version,
        expectedVersion: body.expectedVersion,
      },
      work: () =>
        this.conversations.revertDocument(threadId, ownerId, documentId, body),
      outcomeOf: (document) => ({
        version: document.version,
        chars: document.chars,
      }),
    });
  }

  /** Makes the proposal's text a new version `accepted` (document-coediting Flow 3). */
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
    return this.run({
      route: 'POST /threads/:threadId/documents/:documentId/proposal/accept',
      fields: {
        ownerId,
        threadId,
        documentId,
        expectedVersion: body.expectedVersion,
      },
      work: () =>
        this.conversations.acceptProposal(threadId, ownerId, documentId, body),
      outcomeOf: (document) => ({
        version: document.version,
        chars: document.chars,
      }),
    });
  }

  /** Removes the proposal; the saved text stays (FR-03). */
  @Post(':threadId/documents/:documentId/proposal/reject')
  @HttpCode(200)
  rejectProposal(
    @Param('threadId') threadId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthedRequest,
  ): Promise<Document> {
    const ownerId = req.user.id;
    return this.run({
      route: 'POST /threads/:threadId/documents/:documentId/proposal/reject',
      fields: { ownerId, threadId, documentId },
      work: () =>
        this.conversations.rejectProposal(threadId, ownerId, documentId),
      outcomeOf: (document) => ({ version: document.version }),
    });
  }

  /** The files of the conversation's tree (conversation-files Flow 3). */
  @Get(':threadId/files')
  fileList(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<ThreadFilesResponse> {
    const ownerId = req.user.id;
    return this.run({
      route: 'GET /threads/:threadId/files',
      fields: { ownerId, threadId },
      work: () => this.conversations.fileList(threadId, ownerId),
      outcomeOf: (view) => ({ count: view.files.length }),
    });
  }

  /** The bytes of a file of the conversation as an attachment; the log holds its id, name, kind and size (NFR-01). */
  @Get(':threadId/files/:fileId')
  @Header('X-Content-Type-Options', 'nosniff')
  async file(
    @Param('threadId') threadId: string,
    @Param('fileId') fileId: string,
    @Req() req: AuthedRequest,
  ): Promise<StreamableFile> {
    const ownerId = req.user.id;
    const file = await this.run({
      route: 'GET /threads/:threadId/files/:fileId',
      fields: { ownerId, threadId, fileId },
      work: () => this.conversations.file(threadId, ownerId, fileId),
      outcomeOf: ({ name, kind, size }) => ({ name, kind, size }),
    });
    return new StreamableFile(file.bytes, {
      type: downloadMediaType(file),
      disposition: attachment(file.name),
      length: file.size,
    });
  }

  @Patch(':threadId')
  rename(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(RenameThreadRequestSchema))
    body: RenameThreadRequest,
    @Req() req: AuthedRequest,
  ): Promise<ThreadSummary> {
    const ownerId = req.user.id;
    return this.run({
      route: 'PATCH /threads/:threadId',
      fields: { ownerId, threadId },
      work: () => this.conversations.rename(threadId, ownerId, body.title),
    });
  }

  @Delete(':threadId')
  @HttpCode(204)
  remove(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.run({
      route: 'DELETE /threads/:threadId',
      fields: { ownerId, threadId },
      work: () => this.conversations.delete(threadId, ownerId),
    });
  }

  /**
   * Raises the «seen through» mark of the conversation (improvements design-server.md, Flow 4); without a number — to
   * its last entry (read-marks KD-1).
   */
  @Put(':threadId/seen')
  @HttpCode(204)
  markSeen(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(MarkSeenRequestSchema)) body: MarkSeenRequest,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.run({
      route: 'PUT /threads/:threadId/seen',
      fields: { ownerId, threadId, throughSeq: body.throughSeq ?? null },
      work: () =>
        this.conversations.markSeen(threadId, ownerId, body.throughSeq),
    });
  }

  /** Lowers the «seen through» mark to just before the main agent's last answer (read-marks KD-2). */
  @Put(':threadId/unread')
  @HttpCode(204)
  markUnread(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.run({
      route: 'PUT /threads/:threadId/unread',
      fields: { ownerId, threadId },
      work: () => this.conversations.markUnread(threadId, ownerId),
    });
  }

  /** A new title by the employee's last messages, written as a rename (read-marks KD-5). */
  @Post(':threadId/title')
  @HttpCode(200)
  retitle(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<ThreadSummary> {
    const ownerId = req.user.id;
    return this.run({
      route: 'POST /threads/:threadId/title',
      fields: { ownerId, threadId },
      work: () => this.titles.retitle(threadId, ownerId),
    });
  }

  /** The conversation's own notification level, `null` — as the default (live-feed design-server.md, Flow 4). */
  @Put(':threadId/notification-level')
  @HttpCode(204)
  setNotificationLevel(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(ThreadNotificationLevelRequestSchema))
    body: ThreadNotificationLevelRequest,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.run({
      route: 'PUT /threads/:threadId/notification-level',
      fields: { ownerId, threadId, level: body.level },
      work: () =>
        this.conversations.setNotificationLevel(threadId, ownerId, body.level),
    });
  }

  /** The conversation's place in the list: pinned, in a section or in the dates groups (history-organisation KD-1). */
  @Put(':threadId/place')
  @HttpCode(204)
  setPlace(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(ThreadPlaceRequestSchema))
    body: ThreadPlaceRequest,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.run({
      route: 'PUT /threads/:threadId/place',
      fields: {
        ownerId,
        threadId,
        place: body.place,
        ...(body.place === 'section' ? { sectionId: body.sectionId } : {}),
      },
      work: () => this.conversations.setPlace(threadId, ownerId, body),
    });
  }

  /** Archives the conversation or takes it out of the archive; its place stays (history-organisation KD-1). */
  @Put(':threadId/archived')
  @HttpCode(204)
  setArchived(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(ThreadArchivedRequestSchema))
    body: ThreadArchivedRequest,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.run({
      route: 'PUT /threads/:threadId/archived',
      fields: { ownerId, threadId, archived: body.archived },
      work: () =>
        this.conversations.setArchived(threadId, ownerId, body.archived),
    });
  }

  @Post(':threadId/fork')
  @HttpCode(201)
  fork(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(ForkRequestSchema)) body: ForkRequest,
    @Req() req: AuthedRequest,
  ): Promise<ThreadSummary> {
    const ownerId = req.user.id;
    const recordId = body.edit?.recordId;
    return this.run({
      route: 'POST /threads/:threadId/fork',
      fields: {
        ownerId,
        threadId,
        ...(recordId === undefined ? {} : { recordId }),
      },
      work: () => this.conversations.fork(threadId, ownerId, body),
      outcomeOf: (thread) => ({ forkId: thread.id }),
    });
  }

  @Get(':threadId/forks')
  forks(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<ThreadForksResponse> {
    const ownerId = req.user.id;
    return this.run({
      route: 'GET /threads/:threadId/forks',
      fields: { ownerId, threadId },
      work: () => this.conversations.forks(threadId, ownerId),
      outcomeOf: (page) => ({ count: page.threads.length }),
    });
  }

  /** The outline of the conversation (history-organisation Flow 5); the log holds the count, never the texts. */
  @Get(':threadId/outline')
  outline(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<ThreadOutlineResponse> {
    const ownerId = req.user.id;
    return this.run({
      route: 'GET /threads/:threadId/outline',
      fields: { ownerId, threadId },
      work: () => this.conversations.outline(threadId, ownerId),
      outcomeOf: (outline) => ({ count: outline.rows.length }),
    });
  }

  /**
   * The export file of the conversation as an attachment without a name: the web names it (history-organisation
   * Flow 3). The log holds its size and counts, never its text.
   */
  @Get(':threadId/export')
  @Header('X-Content-Type-Options', 'nosniff')
  async exportFile(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<StreamableFile> {
    const ownerId = req.user.id;
    const exported = await this.run({
      route: 'GET /threads/:threadId/export',
      fields: { ownerId, threadId },
      work: () => this.conversations.exportFile(threadId, ownerId),
      outcomeOf: ({ text, entries, documents, files }) => ({
        bytes: Buffer.byteLength(text, 'utf8'),
        entries,
        documents,
        files,
      }),
    });
    const body = Buffer.from(exported.text, 'utf8');
    return new StreamableFile(body, {
      type: 'application/json; charset=utf-8',
      disposition: 'attachment',
      length: body.byteLength,
    });
  }

  @Post(':threadId/messages')
  @HttpCode(202)
  send(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(SendThreadMessageRequestSchema))
    body: SendThreadMessageRequest,
    @Req() req: AuthedRequest,
  ): Promise<SendMessageResponse> {
    const ownerId = req.user.id;
    const { recordId, model, reasoning, plan } = body;
    return this.run({
      route: 'POST /threads/:threadId/messages',
      fields: {
        ownerId,
        threadId,
        ...(recordId === undefined ? {} : { recordId }),
        ...(model === undefined ? {} : { model }),
        ...(reasoning === undefined ? {} : { reasoning }),
        plan: plan === true,
      },
      work: () => this.conversations.send(threadId, ownerId, body),
      outcomeOf: (sent) => ({ messageId: sent.messageId }),
    });
  }

  /** The model and reasoning level of the conversation's next turn (turn-context KD-2, Flow 1). */
  @Put(':threadId/model')
  setModel(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(ModelChoiceSchema)) body: ModelChoice,
    @Req() req: AuthedRequest,
  ): Promise<ModelChoice> {
    const ownerId = req.user.id;
    return this.run({
      route: 'PUT /threads/:threadId/model',
      fields: {
        ownerId,
        threadId,
        model: body.model,
        reasoning: body.reasoning,
      },
      work: () => this.conversations.setModel(threadId, ownerId, body),
    });
  }

  /** Retries the root's failed turn (turn-context KD-5, Flow 3); no body either way. */
  @Post(':threadId/retry')
  @HttpCode(202)
  retry(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.run({
      route: 'POST /threads/:threadId/retry',
      fields: { ownerId, threadId },
      work: () => this.conversations.retry(threadId, ownerId),
    });
  }

  /** Compacts the root's history at the employee's command (context-compaction KD-8, Flow 4); no body either way. */
  @Post(':threadId/compact')
  @HttpCode(202)
  compact(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.run({
      route: 'POST /threads/:threadId/compact',
      fields: { ownerId, threadId },
      work: () => this.conversations.compact(threadId, ownerId),
    });
  }

  /** Stars the employee's message (composer-context KD-4, Flow 4); a repeat changes nothing. */
  @Put(':threadId/messages/:seq/star')
  @HttpCode(204)
  star(
    @Param('threadId') threadId: string,
    @Param('seq') seq: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.run({
      route: 'PUT /threads/:threadId/messages/:seq/star',
      fields: { ownerId, threadId, seq },
      work: () => this.prompts.star(threadId, ownerId, seq),
    });
  }

  /** Takes the star off every message of the employee with this message's text (DC-12). */
  @Delete(':threadId/messages/:seq/star')
  @HttpCode(204)
  unstar(
    @Param('threadId') threadId: string,
    @Param('seq') seq: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.run({
      route: 'DELETE /threads/:threadId/messages/:seq/star',
      fields: { ownerId, threadId, seq },
      work: () => this.prompts.unstar(threadId, ownerId, seq),
    });
  }

  @Post(':threadId/interrupt')
  @HttpCode(200)
  interrupt(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<InterruptResponse> {
    const ownerId = req.user.id;
    return this.run({
      route: 'POST /threads/:threadId/interrupt',
      fields: { ownerId, threadId },
      work: () => this.conversations.interrupt(threadId, ownerId),
      outcomeOf: (answer) => ({ interruptOutcome: answer.outcome }),
    });
  }

  private run<T>(command: Command<T>): Promise<T> {
    return loggedRoute(this.logger, command, chatRoute('THREAD_NOT_FOUND'));
  }
}
