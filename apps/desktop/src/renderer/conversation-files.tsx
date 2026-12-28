import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import { toast } from 'sonner';
import type { FileSummary, ThreadFilesResponse } from '@overture-os/contracts';
import { type PanelTab } from '@overture-os/client';
import {
  AnswerLinkContext,
  ConversationFileRow,
  ConversationFiles,
  ConversationFileTab,
  FileView,
  useResource,
  useObjectUrl,
  FileDownload,
  MarkdownAnswer,
  type FileViewProps,
} from '@overture-os/ui';
import { useToastScope } from './toast-scope';
import { CodeHeader } from './copy-text';
import {
  desktopVisualizationLanguage,
  followAnswerLink,
  type OpenThreadById,
} from './visualization';

export type OpenPanelTab = (tab: PanelTab, opener: HTMLElement) => void;
export const FilePanelContext = createContext<{
  threadId: string;
  open: OpenPanelTab;
} | null>(null);
const noFiles: ThreadFilesResponse = { files: [] };

export function useThreadFiles(threadId: string | null) {
  const files = useResource(
    () =>
      threadId === null
        ? Promise.resolve(noFiles)
        : window.desktop.listThreadFiles(threadId),
    threadId ?? '',
    'files',
  );
  const { reload } = files;
  useEffect(() => {
    if (threadId === null) return;
    return window.desktop.onEvent((source, event) => {
      if (
        source === threadId &&
        (event.type === 'ready' ||
          (event.type === 'change' && event.data.threadId === threadId))
      )
        reload();
    });
  }, [threadId, reload]);
  return files;
}

export function useDownloadFile() {
  const toasterId = useToastScope();
  const t = useTranslations('chat.files');
  return (file: FileSummary) => {
    window.desktop
      .saveFile(file.id)
      .catch(() =>
        toast.error(t('downloadFailed', { name: file.name }), { toasterId }),
      );
  };
}

export function useFileImage(file: FileSummary) {
  const { data, status } = useResource(
    async () =>
      file.kind === 'image'
        ? new Blob([await window.desktop.readFile(file.id)], {
            type: file.mediaType,
          })
        : null,
    file.id,
    'files',
  );
  return { src: useObjectUrl(data ?? undefined), failed: status === 'error' };
}

export function FileTarget({
  file,
  className,
  children,
}: {
  file: FileSummary;
  className: string;
  children: ReactNode;
}) {
  const panel = useContext(FilePanelContext);
  const t = useTranslations('chat.files');
  const download = useDownloadFile();
  if (!panel || (file.kind !== 'text' && file.kind !== 'image'))
    return (
      <FileDownload file={file} className={className} download={download}>
        {children}
      </FileDownload>
    );
  return (
    <button
      type="button"
      className={className}
      aria-label={t('openInPanel', { name: file.name })}
      onClick={(event) =>
        panel.open(
          {
            kind: 'file',
            fileId: file.id,
            threadId: panel.threadId,
            name: file.name,
          },
          event.currentTarget,
        )
      }
    >
      {children}
    </button>
  );
}

function FileRow({ file, info }: { file: FileSummary; info: string }) {
  const { src } = useFileImage(file);
  const download = useDownloadFile();
  return (
    <ConversationFileRow
      file={file}
      info={info}
      previewSrc={src}
      separateDownload={file.kind === 'text' || file.kind === 'image'}
      download={download}
      renderTarget={(className, children) => (
        <FileTarget file={file} className={className}>
          {children}
        </FileTarget>
      )}
    />
  );
}

export function FilesTab({ threadId }: { threadId: string | null }) {
  return (
    <ConversationFiles
      files={useThreadFiles(threadId)}
      renderRow={(file, info) => <FileRow file={file} info={info} />}
    />
  );
}

function DesktopFileView({ view }: { view: FileViewProps }) {
  const { src, failed } = useFileImage(view.shown.file);
  const download = useDownloadFile();
  if (failed) return view.failure;
  return (
    <FileView
      {...view}
      src={src}
      download={download}
      renderMarkdown={(text) => (
        <MarkdownAnswer
          text={text}
          running={false}
          CodeHeader={CodeHeader}
          componentsByLanguage={desktopVisualizationLanguage}
        />
      )}
    />
  );
}

export function FileTab({
  tab,
  onClose,
  openThread,
}: {
  tab: Extract<PanelTab, { kind: 'file' }>;
  onClose: () => void;
  openThread: OpenThreadById;
}) {
  const t = useTranslations('chat');
  const toasterId = useToastScope();
  return (
    <AnswerLinkContext
      value={(href) =>
        followAnswerLink(href, tab.threadId, openThread).catch(() => {
          toast.error(t('linkOpenFailed'), { toasterId });
        })
      }
    >
      <ConversationFileTab
        tab={tab}
        onClose={onClose}
        api={window.desktop}
        download={useDownloadFile()}
        renderView={(view) => <DesktopFileView view={view} />}
      />
    </AnswerLinkContext>
  );
}
