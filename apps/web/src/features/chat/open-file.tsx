'use client';

import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { FileKind, FileSummary } from '@overture-os/contracts';
import { useOpenTab } from '@/features/chat/feed/feed-context';
import { useShellServices } from '@/lib/shell/shell-services';
import { describeApiError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';

/** Where a press on a file takes it (file-preview KD-5): a panel tab, a new browser tab or the download. */
export type FileRoute = 'panel' | 'newTab' | 'download';

/**
 * An image or a text opens as a panel tab where the feed has a panel to open it in; a PDF always opens in a new
 * browser tab (KD-1); any other file, and an image or a text with nowhere to open, downloads.
 */
function fileRouteOf(kind: FileKind, panelAvailable: boolean): FileRoute {
  if (kind === 'pdf') return 'newTab';
  if ((kind === 'image' || kind === 'text') && panelAvailable) return 'panel';
  return 'download';
}

/**
 * Downloads a conversation file (conversation-files KD-4); a failure — 404, network or any other — is logged and shown
 * as the MC-5 notice, and what was pressed stays as it was (DC-8).
 */
export function useFileDownload(): (
  threadId: string,
  file: FileSummary,
) => void {
  const { apiClient } = useShellServices();
  const t = useTranslations('chat.files');
  return (threadId, file) => {
    const fields = {
      threadId,
      fileId: file.id,
      name: file.name,
      kind: file.kind,
      size: file.size,
    };
    apiClient.downloadThreadFile(threadId, file).then(
      () => logger.info('[web-files] file downloaded', fields),
      (error: unknown) => {
        logger.warn('[web-files] file download failed', {
          ...fields,
          ...describeApiError(error),
        });
        toast.error(t('downloadFailed', { name: file.name }));
      },
    );
  };
}

/**
 * Opens a PDF in a new browser tab (file-preview KD-2): the empty tab opens on the press, which a popup blocker allows;
 * once the bytes arrive it loses its link to this page and goes to their blob URL, which is revoked at once. On a
 * failure the tab closes and the MC-6 notice shows.
 */
function useOpenPdf(): (threadId: string, file: FileSummary) => void {
  const { apiClient } = useShellServices();
  const t = useTranslations('chat.files');
  return (threadId, file) => {
    const fields = {
      threadId,
      fileId: file.id,
      kind: file.kind,
      size: file.size,
    };
    const fail = (error: unknown): void => {
      logger.warn('[web-files] pdf open failed', {
        ...fields,
        ...describeApiError(error),
      });
      toast.error(t('openFailed'));
    };
    const tab = window.open('', '_blank');
    if (tab === null) {
      fail(new Error('The browser did not open a tab'));
      return;
    }
    apiClient.readThreadFile(threadId, file.id).then(
      (bytes) => {
        const url = URL.createObjectURL(
          new Blob([bytes], { type: file.mediaType }),
        );
        tab.opener = null;
        tab.location.href = url;
        // The tab keeps the document it navigated to: the page need not hold the bytes.
        URL.revokeObjectURL(url);
        logger.info('[web-files] pdf opened in a new tab', fields);
      },
      (error: unknown) => {
        tab.close();
        fail(error);
      },
    );
  };
}

/**
 * The one open action of a file's tile, list row and agent's card (file-preview KD-5): `routeOf` tells what a press
 * does, for the control's name; `open` does it, from the conversation the file is read through.
 */
export function useOpenFile(): {
  routeOf: (file: FileSummary) => FileRoute;
  open: (threadId: string, file: FileSummary, button: HTMLElement) => void;
} {
  const openTab = useOpenTab('file');
  const openPdf = useOpenPdf();
  const download = useFileDownload();
  const routeOf = (file: FileSummary): FileRoute =>
    fileRouteOf(file.kind, openTab !== null);
  return {
    routeOf,
    open: (threadId, file, button) => {
      const route = routeOf(file);
      if (route === 'newTab') openPdf(threadId, file);
      else if (route === 'panel' && openTab !== null)
        openTab(
          { kind: 'file', fileId: file.id, threadId, name: file.name },
          button,
        );
      else download(threadId, file);
    },
  };
}
