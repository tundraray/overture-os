'use client';

import type { ReactNode, Ref } from 'react';
import {
  MAX_FILE_MB_MAX,
  MEGABYTE,
  ThreadsErrorCodeSchema,
} from '@overture-os/contracts';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { describeLibraryError } from '@/features/library/library-errors';
import { useShellServices } from '@/lib/shell/shell-services';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';

type ThreadImportInputProps = {
  /** The shell's action "Import conversation from file" clicks it: the button by "New chat" and the palette. */
  ref: Ref<HTMLInputElement>;
  /** The new conversation is opened through the leave guard, as one picked in the list. */
  onImported: (threadId: string) => void;
};

/**
 * HO-10, Flow 4: the hidden file choice of JSON files. A file over `MAX_FILE_MB_MAX` is refused before sending (DC-8):
 * the API behind the Next forwarding would never see it whole. While the server takes the file a status MC-11 with a
 * spinner stands at the bottom; a refusal replaces it with the reason MC-11. The log holds the size, never the file's
 * name or text.
 */
export function ThreadImportInput({ ref, onImported }: ThreadImportInputProps) {
  const t = useTranslations('shell.import');
  const tErrors = useTranslations('errors');
  const { apiClient } = useShellServices();

  const refusalOf = (error: unknown): ReactNode => {
    if (!isApiRequestError(error)) return null;
    const { code, limitMb, fileName } = error;
    if (code === ThreadsErrorCodeSchema.enum.START_REFUSED) {
      const start = describeLibraryError(tErrors, error, {
        where: 'first_message',
      });
      return start?.text ?? t('startRefused');
    }
    if (code === 'IMPORT_INVALID') return t('invalid');
    if (code === 'FILE_TOO_LARGE' && limitMb !== undefined)
      return t('tooLarge', { limit: limitMb });
    if (
      code === 'IMPORT_FILE_TOO_LARGE' &&
      limitMb !== undefined &&
      fileName !== undefined
    )
      return t('fileTooLarge', { name: fileName, limit: limitMb });
    return null;
  };

  const importFile = async (file: File): Promise<void> => {
    if (file.size > MAX_FILE_MB_MAX * MEGABYTE) {
      logger.info('conversation import refused before sending', {
        bytes: file.size,
      });
      toast.error(t('tooLarge', { limit: MAX_FILE_MB_MAX }));
      return;
    }
    const status = toast.loading(t('status'));
    try {
      const thread = await apiClient.importThread(file, t('titleSuffix'));
      toast.dismiss(status);
      logger.info('conversation imported', {
        threadId: thread.id,
        bytes: file.size,
      });
      onImported(thread.id);
    } catch (error) {
      const refusal = refusalOf(error);
      const fields = { bytes: file.size, ...describeApiError(error) };
      if (refusal === null) logger.error('conversation import failed', fields);
      else logger.info('conversation import refused', fields);
      toast.error(refusal ?? t('failed'), { id: status });
    }
  };

  return (
    <input
      ref={ref}
      type="file"
      accept="application/json,.json"
      hidden
      tabIndex={-1}
      onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        // Emptied at once, so choosing the same file again fires a change.
        event.currentTarget.value = '';
        if (file !== undefined) void importFile(file);
      }}
    />
  );
}
