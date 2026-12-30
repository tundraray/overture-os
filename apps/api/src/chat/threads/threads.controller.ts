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
import type { Response } from 'express';

import { LOGGER, type Logger } from '@overture-os/common';
import {
  ForkRequestSchema,
  HistoryQuerySchema,
  ImportTitleSuffixSchema,
  MarkSeenRequestSchema,
  MAX_FILE_MB_MAX,
  ModelChoiceSchema,
  RenameThreadRequestSchema,
  SendThreadMessageRequestSchema,
  ThreadArchivedRequestSchema,
  ThreadListQuerySchema,
  ThreadNotificationLevelRequestSchema,
  ThreadPlaceRequestSchema,
  ToolPairSchema,
  type AgentNode,
  type ConversationView,
  type ForkRequest,
  type HistoryQuery,
  type InterruptResponse,
  type MarkSeenRequest,
  type ModelChoice,
  type RenameThreadRequest,
  type SendMessageResponse,
  type SendThreadMessageRequest,
  type ThreadArchivedRequest,
  type ThreadForksResponse,
  type ThreadListQuery,
  type ThreadListResponse,
  type ThreadNotificationLevelRequest,
  type ThreadOutlineResponse,
  type ThreadPlaceRequest,
  type ThreadSummary,
  type ToolPair,
} from '@overture-os/contracts';

import { httpError } from '../../common/api-error';
import {
  PackageErrors,
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../../common/route-logging.interceptor';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';
import { PromptsService } from '../prompts/prompts.service';
import { receiveForm } from '../receive-form';

import { ConversationsService } from './conversations.service';
import { TitleService } from './title.service';

/**
 * The conversation routes (design-chat.md, Contract Definitions): the former list, create, read, rename
 * and delete, plus the conversation view, its agent tree, send (with a record
 * chip), the model choice, retry, interrupt and the star of a message. Every
 * command is logged once with its route, ids, outcome and duration; a malformed, missing or foreign
 * `threadId` answers the same 404 `THREAD_NOT_FOUND`. The user is always the session's (ADR-0012).
 */
@PackageErrors('THREAD_NOT_FOUND')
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

  @RouteRequest((_body, query) =>
    validFields(ThreadListQuerySchema, query, ({ cursor, filter }) => ({
      hasCursor: cursor !== undefined,
      filter: filter ?? null,
    })),
  )
  @RouteOutcome((page: ThreadListResponse) => ({
    count: page.threads.length,
    pinned: page.pinned?.length ?? null,
    sections: page.sections?.length ?? null,
    counts: page.counts,
  }))
  @Get()
  list(
    @Query(new ZodValidationPipe(ThreadListQuerySchema)) query: ThreadListQuery,
    @Req() req: AuthedRequest,
  ): Promise<ThreadListResponse> {
    const ownerId = req.user.id;
    return this.conversations.list(ownerId, query);
  }

  /**
   * Marks every conversation of the user with a new answer or a failure seen (attention-push KD-3); 204 also when
   * there is nothing to mark. The body is not read.
   */
  @Put('seen')
  @HttpCode(204)
  markAllSeen(@Req() req: AuthedRequest): Promise<void> {
    const ownerId = req.user.id;
    return this.conversations.markAllSeen(ownerId);
  }

  /** The request body is not read. Only an id is handed out: the conversation appears with its first message. */
  @RouteOutcome((thread: ThreadSummary) => ({ threadId: thread.id }))
  @Post()
  @HttpCode(201)
  create(): Promise<ThreadSummary> {
    return Promise.resolve(this.conversations.create());
  }

  /**
   * The export file of the body into a new conversation (history-organisation Flow 4): a `multipart/form-data` body of
   * the part `file` up to `MAX_FILE_MB_MAX` (413 FILE_TOO_LARGE before any parse) and the field `titleSuffix`; anything
   * else is 400 VALIDATION_FAILED. `agents` logs the size and the counts, never the file's text.
   */
  @RouteOutcome((thread: ThreadSummary) => ({ threadId: thread.id }))
  @Post('import')
  @HttpCode(201)
  async importConversation(
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ThreadSummary> {
    const ownerId = req.user.id;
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
    return this.conversations.importConversation(
      ownerId,
      form.file.buffer,
      titleSuffix.data,
    );
  }

  @Get(':threadId')
  get(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<ThreadSummary> {
    const ownerId = req.user.id;
    return this.conversations.get(threadId, ownerId);
  }

  @RouteOutcome((view: ConversationView) => ({
    chatStatus: view.chat.status,
    entries: view.entries.length,
    hasOlder: view.hasOlder,
  }))
  @Get(':threadId/history')
  history(
    @Param('threadId') threadId: string,
    @Query(new ZodValidationPipe(HistoryQuerySchema)) query: HistoryQuery,
    @Req() req: AuthedRequest,
  ): Promise<ConversationView> {
    const ownerId = req.user.id;
    return this.conversations.view(
      threadId,
      ownerId,
      query,
      req.user.installationId,
    );
  }

  @RouteOutcome((nodes: AgentNode[]) => ({ count: nodes.length }))
  @Get(':threadId/agents')
  agents(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<AgentNode[]> {
    const ownerId = req.user.id;
    return this.conversations.agentsTree(threadId, ownerId);
  }

  @Patch(':threadId')
  rename(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(RenameThreadRequestSchema))
    body: RenameThreadRequest,
    @Req() req: AuthedRequest,
  ): Promise<ThreadSummary> {
    const ownerId = req.user.id;
    return this.conversations.rename(threadId, ownerId, body.title);
  }

  @Delete(':threadId')
  @HttpCode(204)
  remove(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.conversations.delete(threadId, ownerId);
  }

  /**
   * Raises the «seen through» mark of the conversation (improvements design-server.md, Flow 4); without a number — to
   * its last entry (read-marks KD-1).
   */
  @RouteRequest((body) =>
    validFields(MarkSeenRequestSchema, body, (request) => ({
      throughSeq: request.throughSeq ?? null,
    })),
  )
  @Put(':threadId/seen')
  @HttpCode(204)
  markSeen(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(MarkSeenRequestSchema)) body: MarkSeenRequest,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.conversations.markSeen(threadId, ownerId, body.throughSeq);
  }

  /** Lowers the «seen through» mark to just before the main agent's last answer (read-marks KD-2). */
  @Put(':threadId/unread')
  @HttpCode(204)
  markUnread(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.conversations.markUnread(threadId, ownerId);
  }

  /** A new title by the user's last messages, written as a rename (read-marks KD-5). */
  @Post(':threadId/title')
  @HttpCode(200)
  retitle(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<ThreadSummary> {
    const ownerId = req.user.id;
    return this.titles.retitle(threadId, ownerId);
  }

  /** The conversation's own notification level, `null` — as the default (live-feed design-server.md, Flow 4). */
  @RouteRequest((body) =>
    validFields(ThreadNotificationLevelRequestSchema, body, (request) => ({
      level: request.level,
    })),
  )
  @Put(':threadId/notification-level')
  @HttpCode(204)
  setNotificationLevel(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(ThreadNotificationLevelRequestSchema))
    body: ThreadNotificationLevelRequest,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.conversations.setNotificationLevel(
      threadId,
      ownerId,
      body.level,
    );
  }

  /** The conversation's place in the list: pinned, in a section or in the dates groups (history-organisation KD-1). */
  @RouteRequest((body) =>
    validFields(ThreadPlaceRequestSchema, body, (request) => ({
      place: request.place,
      ...(request.place === 'section' ? { sectionId: request.sectionId } : {}),
    })),
  )
  @Put(':threadId/place')
  @HttpCode(204)
  setPlace(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(ThreadPlaceRequestSchema))
    body: ThreadPlaceRequest,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.conversations.setPlace(threadId, ownerId, body);
  }

  /** Archives the conversation or takes it out of the archive; its place stays (history-organisation KD-1). */
  @RouteRequest((body) =>
    validFields(ThreadArchivedRequestSchema, body, (request) => ({
      archived: request.archived,
    })),
  )
  @Put(':threadId/archived')
  @HttpCode(204)
  setArchived(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(ThreadArchivedRequestSchema))
    body: ThreadArchivedRequest,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.conversations.setArchived(threadId, ownerId, body.archived);
  }

  /** Takes a tool out of the conversation's permission; 204 also when it is not there. The service logs the pair. */
  @Post(':threadId/granted-tools/revoke')
  @HttpCode(204)
  revokeTool(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(ToolPairSchema)) body: ToolPair,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.conversations.revokeTool(threadId, ownerId, body);
  }

  @RouteRequest((body) =>
    validFields(ForkRequestSchema, body, (request) => ({
      tools: request.edit?.tools ?? [],
    })),
  )
  @RouteOutcome((thread: ThreadSummary) => ({ forkId: thread.id }))
  @Post(':threadId/fork')
  @HttpCode(201)
  fork(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(ForkRequestSchema)) body: ForkRequest,
    @Req() req: AuthedRequest,
  ): Promise<ThreadSummary> {
    const ownerId = req.user.id;
    return this.conversations.fork(
      threadId,
      ownerId,
      body,
      req.user.installationId,
    );
  }

  @RouteOutcome((page: ThreadForksResponse) => ({ count: page.threads.length }))
  @Get(':threadId/forks')
  forks(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<ThreadForksResponse> {
    const ownerId = req.user.id;
    return this.conversations.forks(threadId, ownerId);
  }

  /** The outline of the conversation (history-organisation Flow 5); the log holds the count, never the texts. */
  @RouteOutcome((outline: ThreadOutlineResponse) => ({
    count: outline.rows.length,
  }))
  @Get(':threadId/outline')
  outline(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<ThreadOutlineResponse> {
    const ownerId = req.user.id;
    return this.conversations.outline(threadId, ownerId);
  }

  /**
   * The export file of the conversation as an attachment without a name: the web names it (history-organisation
   * Flow 3). `agents` logs its size and counts, never its text.
   */
  @Get(':threadId/export')
  @Header('X-Content-Type-Options', 'nosniff')
  async exportFile(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<StreamableFile> {
    const ownerId = req.user.id;
    const exported = await this.conversations.exportFile(threadId, ownerId);
    const body = Buffer.from(exported.text, 'utf8');
    return new StreamableFile(body, {
      type: 'application/json; charset=utf-8',
      disposition: 'attachment',
      length: body.byteLength,
    });
  }

  @RouteRequest((body) =>
    validFields(SendThreadMessageRequestSchema, body, (request) => ({
      tools: request.tools ?? [],
      ...(request.model === undefined ? {} : { model: request.model }),
      ...(request.reasoning === undefined
        ? {}
        : { reasoning: request.reasoning }),
      ...(request.projectId === undefined
        ? {}
        : { projectId: request.projectId }),
    })),
  )
  @RouteOutcome((sent: SendMessageResponse) => ({ messageId: sent.messageId }))
  @Post(':threadId/messages')
  @HttpCode(202)
  send(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(SendThreadMessageRequestSchema))
    body: SendThreadMessageRequest,
    @Req() req: AuthedRequest,
  ): Promise<SendMessageResponse> {
    const ownerId = req.user.id;
    return this.conversations.send(
      threadId,
      ownerId,
      body,
      req.user.installationId,
    );
  }

  /** The model and reasoning level of the conversation's next turn (turn-context KD-2, Flow 1). */
  @RouteRequest((body) =>
    validFields(ModelChoiceSchema, body, (request) => ({
      model: request.model,
      reasoning: request.reasoning,
    })),
  )
  @Put(':threadId/model')
  setModel(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(ModelChoiceSchema)) body: ModelChoice,
    @Req() req: AuthedRequest,
  ): Promise<ModelChoice> {
    const ownerId = req.user.id;
    return this.conversations.setModel(threadId, ownerId, body);
  }

  /** Retries the root's failed turn (turn-context KD-5, Flow 3); no body either way. */
  @Post(':threadId/retry')
  @HttpCode(202)
  retry(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.conversations.retry(threadId, ownerId);
  }

  /** Compacts the root's history at the user's command (context-compaction KD-8, Flow 4); no body either way. */
  @Post(':threadId/compact')
  @HttpCode(202)
  compact(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.conversations.compact(
      threadId,
      ownerId,
      req.user.installationId,
    );
  }

  /** Stars the user's message (composer-context KD-4, Flow 4); a repeat changes nothing. */
  @Put(':threadId/messages/:seq/star')
  @HttpCode(204)
  star(
    @Param('threadId') threadId: string,
    @Param('seq') seq: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.prompts.star(threadId, ownerId, seq);
  }

  /** Takes the star off every message of the user with this message's text (DC-12). */
  @Delete(':threadId/messages/:seq/star')
  @HttpCode(204)
  unstar(
    @Param('threadId') threadId: string,
    @Param('seq') seq: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.prompts.unstar(threadId, ownerId, seq);
  }

  @RouteOutcome((answer: InterruptResponse) => ({
    interruptOutcome: answer.outcome,
  }))
  @Post(':threadId/interrupt')
  @HttpCode(200)
  interrupt(
    @Param('threadId') threadId: string,
    @Req() req: AuthedRequest,
  ): Promise<InterruptResponse> {
    const ownerId = req.user.id;
    return this.conversations.interrupt(threadId, ownerId);
  }
}
