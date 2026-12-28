'use client';

import {
  SendToSelectedDialog as SharedSendToSelectedDialog,
  type SelectedDialogProps,
} from '@overture-os/ui';
import { useStore } from 'zustand';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ThreadsErrorCodeSchema } from '@overture-os/contracts';
import { describeLibraryError } from '@/features/library/library-errors';
import { failedText } from '@/i18n/server-text';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { SELECTED_TARGET } from '@/lib/shell/composer-seed';
import { noteThreadMessageAccepted } from '@/lib/shell/message-accepted';
import { useShellServices } from '@/lib/shell/shell-services';
import { useApplePlatform } from '../use-global-shortcuts';

export function SendToSelectedDialog(props: SelectedDialogProps) {
  const services = useShellServices();
  const { composerSeed, apiClient } = services;
  const draft = useStore(
    composerSeed,
    (state) => state.typed.get(SELECTED_TARGET) ?? '',
  );
  const apple = useApplePlatform();
  return (
    <SharedSendToSelectedDialog
      {...props}
      apple={apple}
      draft={draft}
      onDraftChange={(value) => composerSeed.type(SELECTED_TARGET, value)}
      onReport={(details) =>
        logger.info('[web-shell] selection action done', details)
      }
      refusalText={(cause) => <RefusalReason cause={cause} />}
      send={async (row, text) => {
        try {
          await apiClient.sendThreadMessage(row.remoteId, text, row.sendKey);
        } catch (cause) {
          const failure = describeApiError(cause);
          const fields = { threadId: row.remoteId, ...failure };
          const { status } = failure;
          if (status !== undefined && status >= 400 && status < 500)
            logger.info(
              '[web-shell] message to a selected conversation refused',
              fields,
            );
          else
            logger.warn(
              '[web-shell] message to a selected conversation failed',
              fields,
            );
          throw cause;
        }
        noteThreadMessageAccepted(services, row.id);
      }}
    />
  );
}

/** The text the conversation's own message field would show, a deleted conversation, or the general reason. */
function RefusalReason({ cause }: { cause: unknown }): ReactNode {
  const t = useTranslations('shell.thread');
  const tErrors = useTranslations('errors');
  const own = describeLibraryError(tErrors, cause, { where: 'message' });
  if (own !== null) return own.text;
  return isApiRequestError(cause) &&
    cause.code === ThreadsErrorCodeSchema.enum.THREAD_NOT_FOUND
    ? t('deleted')
    : failedText(tErrors, 'send', cause);
}
