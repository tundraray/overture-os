import { ipcMain, type WebContents } from 'electron';
import { z } from 'zod';
import type { Logger } from '@overture-os/common';
import {
  ConversationSearchQuerySchema,
  FileSummarySchema,
  ForkRequestSchema,
  HistoryQuerySchema,
  ModelChoiceSchema,
  PageQuerySchema,
  PromptHistoryRowSchema,
  SendThreadMessageRequestSchema,
  ThreadArchivedRequestSchema,
  ThreadIdSchema,
  ThreadListQuerySchema,
} from '@overture-os/contracts';
import {
  FileUploadSchema,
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
            return { ok: false, message: error.message };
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
  const thread = z.tuple([ThreadIdSchema]);
  const message = z.tuple([ThreadIdSchema, PromptHistoryRowSchema.shape.seq]);
  const file = z.tuple([FileSummarySchema.shape.id]);
  handle('currentUser', empty, actions.currentUser);
  handle('signIn', empty, actions.signIn);
  handle('cancelSignIn', empty, actions.cancelSignIn);
  handle('signOut', empty, actions.signOut);
  handle('copyText', z.tuple([z.string()]), actions.copyText);
  handle('copyMessageLink', message, actions.copyMessageLink);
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
  handle('watch', thread, actions.watch);
  handle('unwatch', empty, actions.unwatch);
}
