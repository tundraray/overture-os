'use client';

import { DownloadIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ThreadFile } from '@overture-os/contracts';
import { FileName } from '@/features/chat/conversation-file';
import { FileView } from '@/features/chat/file-view';
import { useFileDownload } from '@/features/chat/open-file';
import { useFileLine } from '@/features/chat/files-tab';
import { useShellServices } from '@/lib/shell/shell-services';
import type { PanelTab } from '@/lib/shell/panel-store';
import { TabClosed, TabLoading } from '@/components/tab-state';
import { Button } from '@/components/ui/button';
import { useResource } from '@/hooks/use-resource';

type FileTabParams = Extract<PanelTab, { kind: 'file' }>;

/** What the tab shows: the file's line from the conversation's list and, for a text, its first 200 KB. */
type FilePreview = { file: ThreadFile; text: string | null };

/**
 * The tab of a conversation file: the conversation's list gives the file's line, then an image shows from its download
 * address and a text from its first 200 KB. A file the list lacks, or of a kind the panel does not show, reads as
 * `null` — the same failure as a failed read.
 */
export function FileTab({
  tab: { threadId, fileId },
  onClose,
}: {
  tab: FileTabParams;
  onClose: () => void;
}) {
  const t = useTranslations('chat.files');
  const { apiClient } = useShellServices();
  const download = useFileDownload();
  const lineOf = useFileLine();
  const { status, data } = useResource<FilePreview | null>(
    async () => {
      const { files } = await apiClient.listThreadFiles(threadId);
      const file = files.find((one) => one.id === fileId);
      if (file === undefined) return null;
      if (file.kind === 'image') return { file, text: null };
      if (file.kind !== 'text') return null;
      return { file, text: await apiClient.readFileText(fileId) };
    },
    `${threadId}:${fileId}`,
    'files',
  );
  const failure = <TabClosed text={t('openFailed')} onClose={onClose} />;
  if (status === 'error' || data === null) return failure;
  if (data === undefined) return <TabLoading label={t('tab.opening')} />;
  const { file, text } = data;
  return (
    <FileView
      shown={{ file, text }}
      heading={
        <h2 title={file.name} className="min-w-0">
          <FileName name={file.name} className="text-heading font-semibold" />
        </h2>
      }
      line={() => lineOf(file)}
      actions={
        <Button variant="ghost" size="sm" onClick={() => download(file)}>
          <DownloadIcon aria-hidden className="size-3.5" />
          {t('card.download')}
        </Button>
      }
      failure={failure}
    />
  );
}
