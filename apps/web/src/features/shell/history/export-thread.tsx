'use client';

import { FileDownIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { threadsApiClient } from '@/features/chat/threads-api-client';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { MENU_ROW } from '../notifications/thread-notifications-menu';

// Characters Windows, macOS or Linux refuse in a file name, and control characters.
const NOT_IN_FILE_NAME = /[<>:"/\\|?*\p{Cc}]/gu;

/**
 * MC-10: "{title}.json" with each character a file name cannot hold replaced by "-"; a conversation without a title
 * is named `untitled`, in the interface language.
 */
export function exportFileName(
  title: string | null | undefined,
  untitled: string,
): string {
  const name = title?.trim() || untitled;
  return `${name.replace(NOT_IN_FILE_NAME, '-')}.json`;
}

/**
 * HO-09: the conversation's export file, saved by the browser under the name MC-10 — the menus and the palette. A
 * refusal shows MC-10: the limit of `EXPORT_TOO_LARGE`, the general text otherwise.
 */
export function useExportThread(): (
  threadId: string,
  title: string | null | undefined,
) => Promise<void> {
  const t = useTranslations('shell.export');
  return async (threadId, title) => {
    try {
      await threadsApiClient.exportThread(
        threadId,
        exportFileName(title, t('untitled')),
      );
    } catch (error) {
      logger.error('conversation export failed', {
        threadId,
        ...describeApiError(error),
      });
      toast.error(
        isApiRequestError(error) &&
          error.code === 'EXPORT_TOO_LARGE' &&
          error.limitMb !== undefined
          ? t('tooLarge', { limit: error.limitMb })
          : t('failed'),
      );
    }
  };
}

/** HO-09 "Export to file" in the row's menu and the archive row's menu. */
export function ExportThreadItem({
  threadId,
  title,
}: {
  threadId: string;
  title: string | null | undefined;
}) {
  const t = useTranslations('shell.export');
  const exportThread = useExportThread();
  return (
    <DropdownMenuItem
      className={MENU_ROW}
      onClick={() => void exportThread(threadId, title)}
    >
      <FileDownIcon aria-hidden />
      {t('action')}
    </DropdownMenuItem>
  );
}
