'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FolderOpen, DownloadIcon, ImageIcon } from 'lucide-react';
import type { FC } from 'react';
import type { FileSummary } from '@overture-os/contracts';
import { FileTileText, fileKindIcon } from './conversation-file';
import { TooltipIconButton } from './tooltip-icon-button';
import { cn } from './utils';
import { useFormatter, useTranslations } from 'use-intl';
import type { ThreadFile, ThreadFilesResponse } from '@overture-os/contracts';
import type { Resource } from './use-resource';
import { TabLoading } from './tab-state';
import { TabError } from './panel-read';
import { formatFileSize, formatListTime } from './formats';

/** The line about a file (conversation-files MC-9): «{size} · {who} · {time}», in the list and on its tab. */
export function useFileLine(): (file: ThreadFile) => string {
  const t = useTranslations('chat.files.list');
  const tFormats = useTranslations('formats');
  const format = useFormatter();
  return (file) =>
    t('row', {
      size: formatFileSize(tFormats, file.size),
      who:
        file.addedBy === null
          ? t('you')
          : file.addedBy.chat
            ? t('chat')
            : file.addedBy.name,
      time: formatListTime(format, file.createdAt),
    });
}

/**
 * The view «Files» of the conversation (conversation-files CF-08, Screen 3): every file of the conversation, newest
 * first, each row downloading its file; loading, empty and error states. After "Try again" the focus goes to the first
 * row or to the empty state's line (UXRD, Accessibility).
 */
export function ConversationFiles({
  files,
  renderRow,
}: {
  files: Resource<ThreadFilesResponse>;
  renderRow: (file: ThreadFile, info: string) => ReactNode;
}) {
  const t = useTranslations('chat.files.list');
  const lineOf = useFileLine();
  const [retried, setRetried] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const emptyRef = useRef<HTMLParagraphElement>(null);
  const read = files.data;

  useEffect(() => {
    if (!retried || read === undefined) return;
    (
      listRef.current?.querySelector<HTMLElement>('a, button') ??
      emptyRef.current
    )?.focus();
    // The focus moves once per "Try again".
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRetried(false);
  }, [retried, read]);

  if (files.status === 'loading' && read === undefined)
    return <TabLoading label={t('loading')} />;
  if (read === undefined)
    return (
      <TabError
        text={t('loadError')}
        onRetry={() => {
          setRetried(true);
          files.reload();
        }}
      />
    );
  // Without a conversation there is nothing to read: the list is empty.
  if (read.files.length === 0)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
        <FolderOpen aria-hidden className="text-muted-foreground size-6" />
        <p ref={emptyRef} tabIndex={-1} className="text-foreground text-ui">
          {t('empty')}
        </p>
        <p className="text-muted-foreground max-w-80 text-caption">
          {t('emptyHint')}
        </p>
      </div>
    );

  return (
    <ul
      ref={listRef}
      role="list"
      aria-label={t('name')}
      className="flex flex-col"
    >
      {read.files.map((file) => (
        <li key={file.id}>{renderRow(file, lineOf(file))}</li>
      ))}
    </ul>
  );
}
const ROW_CLASS =
  'group hover:bg-state-hover flex min-h-12 items-center gap-2 rounded-md px-2 py-1.5 max-md:min-h-14';

/**
 * A row of the view «Files» (conversation-file.md, variant «List row»; CF-08, file-preview FP-03): a 32 px thumbnail
 * of an image or the kind icon, the name and «{size} · {who} · {time}». The row of an image, a PDF or a text opens it
 * and its download icon is a button of its own; the row of any other file downloads it, the icon only marking that.
 */
export const ConversationFileRow: FC<{
  file: FileSummary;
  renderTarget: (className: string, children: ReactNode) => ReactNode;
  previewSrc?: string;
  separateDownload: boolean;
  download: (file: FileSummary) => void;
  info: string;
}> = ({ file, info, previewSrc, renderTarget, separateDownload, download }) => {
  const t = useTranslations('chat.files.card');
  const [previewFailed, setPreviewFailed] = useState(false);
  const preview = previewSrc !== undefined && !previewFailed;
  const text = (
    <FileTileText
      icon={file.kind === 'image' ? ImageIcon : fileKindIcon(file.name)}
      name={file.name}
      info={info}
      lead={
        preview ? (
          <img
            src={previewSrc}
            alt=""
            onError={() => setPreviewFailed(true)}
            className="size-8 shrink-0 rounded-md object-cover"
          />
        ) : undefined
      }
    />
  );
  if (!separateDownload)
    return renderTarget(
      ROW_CLASS,
      <>
        {text}
        <DownloadIcon
          aria-hidden
          className="text-subtle-foreground group-hover:text-foreground size-4 shrink-0"
        />
      </>,
    );
  return (
    <div className="flex items-center gap-1">
      {renderTarget(cn(ROW_CLASS, 'min-w-0 flex-1'), text)}
      <TooltipIconButton
        tooltip={t('download')}
        aria-label={t('downloadLabel', { name: file.name })}
        type="button"
        variant="ghost"
        side="top"
        onClick={() => download(file)}
        className="text-subtle-foreground hover:text-foreground size-7 shrink-0 p-0 max-md:size-9 touch:size-9"
      >
        <DownloadIcon aria-hidden className="size-4" />
      </TooltipIconButton>
    </div>
  );
};
