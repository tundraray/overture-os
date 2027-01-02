import { ipcMain, type WebContents } from 'electron';
import { z } from 'zod';

import { McpConnectTargetSchema } from '@overture-os/client';
import type { Logger } from '@overture-os/common';
import {
  CliChoiceSchema,
  CliConversationSchema,
  CliDecisionSchema,
  CliExecutorSchema,
  CliMessageSchema,
  FileSummarySchema,
  PlaceFolderSchema,
  PlaceIdSchema,
  ProjectPreferencesSchema,
  ThreadIdSchema,
} from '@overture-os/contracts';

import {
  AttentionSchema,
  NotificationSchema,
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
          if (error instanceof DesktopError) {
            return { ok: false, message: error.message };
          }
          if (error instanceof Error && error.name === 'AbortError') {
            return { ok: false, message: 'Operation cancelled.' };
          }

          logger.error('desktop operation failed', {
            operation,
            durationMs: Date.now() - start,
            error,
          });

          return { ok: false, message: 'Unable to complete the operation.' };
        }
      },
    );
  }

  const empty = z.tuple([]);

  handle(
    'setUnsavedChangesPrompt',
    z.tuple([UnsavedChangesPromptSchema]),
    actions.setUnsavedChangesPrompt,
  );

  handle(
    'beginMcpConnect',
    z.tuple([McpConnectTargetSchema]),
    actions.beginMcpConnect,
  );

  handle(
    'cancelMcpConnect',
    z.tuple([McpConnectTargetSchema]),
    actions.cancelMcpConnect,
  );

  handle('currentUser', empty, actions.currentUser);
  handle('signIn', empty, actions.signIn);
  handle('cancelSignIn', empty, actions.cancelSignIn);
  handle('signOut', empty, actions.signOut);
  handle('openInBrowser', z.tuple([z.string()]), actions.openInBrowser);
  handle('focusWindow', empty, actions.focusWindow);

  handle(
    'showNotification',
    z.tuple([NotificationSchema]),
    actions.showNotification,
  );

  handle(
    'closeNotification',
    z.tuple([NotificationSchema.shape.key]),
    actions.closeNotification,
  );

  handle('setAttention', z.tuple([AttentionSchema]), actions.setAttention);
  const project = z.tuple([z.uuid()]);
  handle('readProject', project, actions.readProject);
  handle('chooseFolder', empty, actions.chooseFolder);
  handle('chooseProjectFolder', project, actions.chooseProjectFolder);
  handle('chooseProjectFile', project, actions.chooseProjectFile);

  handle(
    'saveProjectSidebar',
    z.tuple([z.uuid(), ProjectPreferencesSchema]),
    actions.saveProjectSidebar,
  );

  const executor = z.tuple([CliExecutorSchema]);
  handle('cliState', executor, actions.cliState);
  handle('checkCli', executor, actions.checkCli);

  handle(
    'preparePlace',
    z.tuple([PlaceIdSchema, PlaceFolderSchema, z.array(FileSummarySchema)]),
    actions.preparePlace,
  );

  handle('placeOf', z.tuple([PlaceIdSchema]), actions.placeOf);

  const conversation = z.tuple([CliConversationSchema]);
  handle('openCli', conversation, actions.openCli);

  handle(
    'sendCli',
    z.tuple([CliConversationSchema, CliMessageSchema]),
    actions.sendCli,
  );

  handle('interruptCli', z.tuple([ThreadIdSchema]), actions.interruptCli);
  handle('compactCli', conversation, actions.compactCli);

  handle(
    'decideCli',
    z.tuple([ThreadIdSchema, z.uuid(), CliDecisionSchema]),
    actions.decideCli,
  );

  handle(
    'chooseCli',
    z.tuple([CliConversationSchema, CliChoiceSchema]),
    actions.chooseCli,
  );

  const waiting = z.tuple([ThreadIdSchema, z.string().min(1)]);
  handle('sendHeldCli', waiting, actions.sendHeldCli);
  handle('deleteHeldCli', waiting, actions.deleteHeldCli);
}
