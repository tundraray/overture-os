import { ipcMain, type WebContents } from 'electron';
import { z } from 'zod';
import { McpConnectTargetSchema } from '@overture-os/client';
import type { Logger } from '@overture-os/common';
import {
  ConfirmationSchema,
  AgentViewSchema,
  SendMessageRequestSchema,
  ToolPairSchema,
  DocumentIdSchema,
  DocumentVersionSchema,
  SaveDocumentBodySchema,
  RevertDocumentBodySchema,
  AcceptProposalBodySchema,
  RejectProposalBodySchema,
  DelayMessageRequestSchema,
  DelayedMessageSchema,
  MentionOptionsQuerySchema,
  ConversationSearchQuerySchema,
  DecisionRequestSchema,
  FileSummarySchema,
  ForkRequestSchema,
  HistoryQuerySchema,
  ImportTitleSuffixSchema,
  MarkSeenRequestSchema,
  ModelChoiceSchema,
  PageQuerySchema,
  PromptHistoryQuerySchema,
  PromptHistoryRowSchema,
  RecordNameSchema,
  RenameThreadRequestSchema,
  SectionNameRequestSchema,
  SectionOrderRequestSchema,
  SendThreadMessageRequestSchema,
  ThreadArchivedRequestSchema,
  ThreadIdSchema,
  ThreadListQuerySchema,
  ThreadNotificationLevelRequestSchema,
  ThreadPlaceRequestSchema,
  ThreadSummarySchema,
} from '@overture-os/contracts';
import {
  FileUploadSchema,
  UnsavedChangesPromptSchema,
  type DesktopActions,
  type Reply,
} from '../shared/desktop';
import { DesktopError } from './desktop';

export function registerBridge(
  window: WebContents,
  entry: string,
  actions: DesktopActions,
  logger: Logger,
) {
  function handle<Args extends unknown[], Result>(
    operation: keyof DesktopActions,
    schema: z.ZodType<Args>,
    run: (...args: Args) => Promise<Result>,
  ) {
    ipcMain.handle(
      operation,
      async (event, ...args: unknown[]): Promise<Reply<Result>> => {
        const { sender, senderFrame } = event;
        if (
          sender !== window ||
          senderFrame !== window.mainFrame ||
          senderFrame.url !== entry
        ) {
          logger.info('desktop sender refused', { operation });
          return { ok: false, message: 'Access denied.' };
        }
        const parsed = schema.safeParse(args);
        if (!parsed.success) {
          logger.info('desktop arguments refused', { operation });
          return { ok: false, message: 'Invalid request.' };
        }
        const start = Date.now();
        try {
          const value = await run(...parsed.data);
          logger.debug('desktop operation complete', {
            operation,
            durationMs: Date.now() - start,
          });
          return { ok: true, value };
        } catch (error) {
          if (error instanceof DesktopError)
            return {
              ok: false,
              message: error.message,
              refusal: error.refusal,
            };
          if (error instanceof Error && error.name === 'AbortError') {
            return { ok: false, message: 'Operation cancelled.' };
          }
          logger.error('desktop operation failed', {
            operation,
            durationMs: Date.now() - start,
            errorType: error instanceof Error ? error.name : typeof error,
          });
          return { ok: false, message: 'Unable to complete the operation.' };
        }
      },
    );
  }

  const empty = z.tuple([]);
  const sectionId = SectionOrderRequestSchema.shape.sectionIds.element;
  const sectionName = SectionNameRequestSchema.shape.name;
  const thread = z.tuple([ThreadIdSchema]);
  const message = z.tuple([ThreadIdSchema, PromptHistoryRowSchema.shape.seq]);
  const file = z.tuple([FileSummarySchema.shape.id]);
  const agentId = AgentViewSchema.shape.agentId;
  const agent = z.tuple([agentId]);
  const doc = z.tuple([DocumentIdSchema]);
  handle(
    'setUnsavedChangesPrompt',
    z.tuple([UnsavedChangesPromptSchema]),
    actions.setUnsavedChangesPrompt,
  );
  handle('listThreadFiles', thread, actions.listThreadFiles);
  handle('readFileText', file, actions.readFileText);
  handle(
    'revokeTool',
    z.tuple([ThreadIdSchema, ToolPairSchema]),
    actions.revokeTool,
  );
  handle('getThreadDocuments', thread, actions.getThreadDocuments);
  handle('getDocument', doc, actions.getDocument);
  handle('getDocumentVersions', doc, actions.getDocumentVersions);
  handle(
    'getDocumentVersion',
    z.tuple([DocumentIdSchema, DocumentVersionSchema.shape.version]),
    actions.getDocumentVersion,
  );
  handle(
    'saveDocument',
    z.tuple([DocumentIdSchema, SaveDocumentBodySchema]),
    actions.saveDocument,
  );
  handle(
    'revertDocument',
    z.tuple([DocumentIdSchema, RevertDocumentBodySchema]),
    actions.revertDocument,
  );
  handle(
    'acceptDocumentProposal',
    z.tuple([DocumentIdSchema, AcceptProposalBodySchema]),
    actions.acceptDocumentProposal,
  );
  handle(
    'rejectDocumentProposal',
    z.tuple([DocumentIdSchema, RejectProposalBodySchema]),
    actions.rejectDocumentProposal,
  );
  handle(
    'getAgentPage',
    z.tuple([agentId, HistoryQuerySchema]),
    actions.getAgentPage,
  );
  handle(
    'getInherited',
    z.tuple([agentId, z.number().int().nonnegative()]),
    actions.getInherited,
  );
  handle('getAgentTasks', agent, actions.getAgentTasks);
  handle('getRun', agent, actions.getRun);
  handle(
    'sendAgentMessage',
    z.tuple([
      agentId,
      SendMessageRequestSchema.shape.text,
      SendMessageRequestSchema.shape.sendKey,
    ]),
    actions.sendAgentMessage,
  );
  handle('interruptAgent', agent, actions.interruptAgent);
  handle('stopAgent', agent, actions.stopAgent);
  handle('restartAgent', agent, actions.restartAgent);
  handle('watchAgent', agent, actions.watchAgent);
  handle('unwatchAgent', agent, actions.unwatchAgent);
  handle(
    'beginMcpConnect',
    z.tuple([McpConnectTargetSchema]),
    actions.beginMcpConnect,
  );
  handle(
    'cancelMcpConnect',
    z.tuple([McpConnectTargetSchema.shape.decisionId]),
    actions.cancelMcpConnect,
  );
  handle('currentUser', empty, actions.currentUser);
  handle('signIn', empty, actions.signIn);
  handle('cancelSignIn', empty, actions.cancelSignIn);
  handle('signOut', empty, actions.signOut);
  handle('copyText', z.tuple([z.string()]), actions.copyText);
  handle('copyMessageLink', message, actions.copyMessageLink);
  handle(
    'openAnswerLink',
    z.tuple([z.string(), ThreadIdSchema]),
    actions.openAnswerLink,
  );
  handle('copyThreadLink', thread, actions.copyThreadLink);
  handle('uploadFile', z.tuple([FileUploadSchema]), actions.uploadFile);
  handle('readFile', file, actions.readFile);
  handle('saveFile', file, actions.saveFile);
  handle('models', empty, actions.models);
  handle(
    'listThreads',
    z.tuple([ThreadListQuerySchema.optional()]),
    actions.listThreads,
  );
  handle('createThread', empty, actions.createThread);
  handle('getThread', thread, actions.getThread);
  handle('getThreadForks', thread, actions.getThreadForks);
  handle('getThreadOutline', thread, actions.getThreadOutline);
  handle(
    'listPrompts',
    z.tuple([PromptHistoryQuerySchema]),
    actions.listPrompts,
  );
  handle('compactThread', thread, actions.compactThread);
  handle('getThreadAgents', thread, actions.getThreadAgents);
  handle('listRecords', empty, actions.listRecords);
  handle(
    'mentionOptions',
    z.tuple([MentionOptionsQuerySchema]),
    actions.mentionOptions,
  );
  handle(
    'delayMessage',
    z.tuple([ThreadIdSchema, DelayMessageRequestSchema]),
    (threadId, body) =>
      actions.delayMessage(threadId, {
        ...body,
        tools: body.tools ?? [],
        files: body.files ?? [],
        mentions: body.mentions ?? [],
      }),
  );
  const delayed = z.tuple([ThreadIdSchema, DelayedMessageSchema.shape.id]);
  handle('sendDelayed', delayed, actions.sendDelayed);
  handle('deleteDelayed', delayed, actions.deleteDelayed);
  handle(
    'readBriefLearning',
    z.tuple([RecordNameSchema]),
    actions.readBriefLearning,
  );
  handle(
    'renameThread',
    z.tuple([RenameThreadRequestSchema.extend({ threadId: ThreadIdSchema })]),
    actions.renameThread,
  );
  handle('regenerateTitle', thread, actions.regenerateTitle);
  handle('deleteThread', thread, actions.deleteThread);
  handle(
    'exportThread',
    z.tuple([
      ThreadIdSchema,
      ThreadSummarySchema.shape.title,
      z.string().min(1),
    ]),
    actions.exportThread,
  );
  handle(
    'importThread',
    z.tuple([ImportTitleSuffixSchema]),
    actions.importThread,
  );
  handle(
    'markSeen',
    z.tuple([ThreadIdSchema, MarkSeenRequestSchema.shape.throughSeq]),
    actions.markSeen,
  );
  handle('markUnread', thread, actions.markUnread);
  handle('markAllSeen', empty, actions.markAllSeen);
  handle(
    'setNotificationLevel',
    z.tuple([ThreadIdSchema, ThreadNotificationLevelRequestSchema.shape.level]),
    actions.setNotificationLevel,
  );
  handle('createSection', z.tuple([sectionName]), actions.createSection);
  handle(
    'renameSection',
    z.tuple([sectionId, sectionName]),
    actions.renameSection,
  );
  handle('deleteSection', z.tuple([sectionId]), actions.deleteSection);
  handle(
    'orderSections',
    z.tuple([SectionOrderRequestSchema.shape.sectionIds]),
    actions.orderSections,
  );
  handle(
    'placeThread',
    z.tuple([ThreadIdSchema, ThreadPlaceRequestSchema]),
    actions.placeThread,
  );
  handle(
    'searchConversations',
    z.tuple([
      ConversationSearchQuerySchema.shape.q,
      ConversationSearchQuerySchema.omit({ q: true })
        .extend({ archived: z.boolean().optional() })
        .optional(),
    ]),
    actions.searchConversations,
  );
  handle(
    'listArchive',
    z.tuple([PageQuerySchema.shape.cursor]),
    actions.listArchive,
  );
  handle(
    'setThreadArchived',
    z.tuple([ThreadIdSchema, ThreadArchivedRequestSchema.shape.archived]),
    actions.setThreadArchived,
  );
  handle(
    'forkThread',
    z.tuple([ThreadIdSchema, ForkRequestSchema.optional()]),
    actions.forkThread,
  );
  handle('starMessage', message, actions.starMessage);
  handle('unstarMessage', message, actions.unstarMessage);
  handle(
    'setThreadModel',
    z.tuple([ThreadIdSchema, ModelChoiceSchema]),
    actions.setThreadModel,
  );
  handle('interruptThread', thread, actions.interruptThread);
  handle('retryThread', thread, actions.retryThread);
  handle(
    'decide',
    z.tuple([
      ConfirmationSchema.options[0].shape.decisionId,
      DecisionRequestSchema,
    ]),
    actions.decide,
  );
  handle(
    'getConversation',
    z.tuple([ThreadIdSchema, HistoryQuerySchema]),
    actions.getConversation,
  );
  handle(
    'sendThreadMessage',
    z.tuple([ThreadIdSchema, SendThreadMessageRequestSchema]),
    (threadId, { text, sendKey, ...fields }) =>
      actions.sendThreadMessage(threadId, text, sendKey, fields),
  );
  const watchedThread = z.tuple([ThreadIdSchema.nullable()]);
  handle('watch', watchedThread, actions.watch);
  handle('unwatch', watchedThread, actions.unwatch);
}
