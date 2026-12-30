'use client';

import { FileUpIcon } from 'lucide-react';
import type { Ref } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import { describeApiError, threadImportSizeRefusal } from '@overture-os/client';

import { useLogger } from '../../../app-platform';
import { useShellServices } from '../../../lib/shell/shell-services';
import { SidebarMenuAction } from '../../../sidebar-menu';
import { useThreadTransferErrors } from '../../../thread-transfer-errors';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../tooltip';

/** The button by "New chat" that opens the file choice. */
export function ImportThreadAction({ onClick }: { onClick: () => void }) {
  const t = useTranslations('shell.import');
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <SidebarMenuAction aria-label={t('action')} onClick={onClick} />
        }
      >
        <FileUpIcon aria-hidden />
      </TooltipTrigger>
      <TooltipContent>{t('action')}</TooltipContent>
    </Tooltip>
  );
}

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
  const logger = useLogger();
  const t = useTranslations('shell.import');
  const { importRefusal } = useThreadTransferErrors();
  const { apiClient } = useShellServices();

  const importFile = async (file: File): Promise<void> => {
    const oversized = threadImportSizeRefusal(file.size);
    if (oversized) {
      logger.info('conversation import refused before sending', {
        bytes: file.size,
      });
      toast.error(importRefusal(oversized));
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
      const refusal = importRefusal(error);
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
