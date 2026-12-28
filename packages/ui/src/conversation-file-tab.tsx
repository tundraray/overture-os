'use client';
import type { ReactNode, ComponentProps } from 'react';
import { useTranslations } from 'use-intl';
import { DownloadIcon } from 'lucide-react';
import type { PanelTab } from '@overture-os/client';
import type {
  FileSummary,
  ThreadFile,
  ThreadFilesResponse,
} from '@overture-os/contracts';
import { FileName } from './conversation-file';
import { Button } from './button';
import { useFileLine } from './conversation-files';
import { TabClosed, TabLoading } from './tab-state';
import { useResource } from './use-resource';
import type { FileView } from './file-preview';

export type FileViewProps = Pick<
  ComponentProps<typeof FileView>,
  'shown' | 'heading' | 'line' | 'actions' | 'failure'
>;
type FileTabParams = Extract<PanelTab, { kind: 'file' }>;

/** What the tab shows: the file's line from the conversation's list and, for a text, its first 200 KB. */
type FilePreview = { file: ThreadFile; text: string | null };

/**
 * The tab of a conversation file: the conversation's list gives the file's line, then an image shows from its download
 * address and a text from its first 200 KB. A file the list lacks, or of a kind the panel does not show, reads as
 * `null` — the same failure as a failed read.
 */
export function ConversationFileTab({
  api,
  download,
  renderView,
  tab: { threadId, fileId },
  onClose,
}: {
  api: {
    listThreadFiles: (id: string) => Promise<ThreadFilesResponse>;
    readFileText: (id: string) => Promise<string>;
  };
  download: (file: FileSummary) => void;
  renderView: (props: FileViewProps) => ReactNode;
  tab: FileTabParams;
  onClose: () => void;
}) {
  const t = useTranslations('chat.files');
  const lineOf = useFileLine();
  const { status, data } = useResource<FilePreview | null>(
    async () => {
      const { files } = await api.listThreadFiles(threadId);
      const file = files.find((one) => one.id === fileId);
      if (file === undefined) return null;
      if (file.kind === 'image') return { file, text: null };
      if (file.kind !== 'text') return null;
      return { file, text: await api.readFileText(fileId) };
    },
    `${threadId}:${fileId}`,
    'files',
  );
  const failure = <TabClosed text={t('openFailed')} onClose={onClose} />;
  if (status === 'error' || data === null) return failure;
  if (data === undefined) return <TabLoading label={t('tab.opening')} />;
  const { file, text } = data;
  return renderView({
    shown: { file, text },
    heading: (
      <h2 title={file.name} className="min-w-0">
        <FileName name={file.name} className="text-heading font-semibold" />
      </h2>
    ),
    line: () => lineOf(file),
    actions: (
      <Button variant="ghost" size="sm" onClick={() => download(file)}>
        <DownloadIcon aria-hidden className="size-3.5" />
        {t('card.download')}
      </Button>
    ),
    failure,
  });
}
