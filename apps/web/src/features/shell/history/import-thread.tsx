'use client';

import type { Ref } from 'react';
import { MAX_FILE_MB_MAX, MEGABYTE } from '@overture-os/contracts';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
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
  const { apiClient } = useShellServices();

  const refusalOf = (error: unknown): string => {
    if (!isApiRequestError(error)) return t('failed');
    const { code, limitMb, fileName } = error;
    if (code === 'IMPORT_INVALID') return t('invalid');
    if (code === 'FILE_TOO_LARGE' && limitMb !== undefined)
      return t('tooLarge', { limit: limitMb });
    if (
      code === 'IMPORT_FILE_TOO_LARGE' &&
      limitMb !== undefined &&
      fileName !== undefined
    )
      return t('fileTooLarge', { name: fileName, limit: limitMb });
    return t('failed');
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
      logger.error('conversation import failed', {
        bytes: file.size,
        ...describeApiError(error),
      });
      toast.error(refusalOf(error), { id: status });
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
