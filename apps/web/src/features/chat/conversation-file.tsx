'use client';

import { fileContentUrl } from '@overture-os/client';
import {
  FileDownload,
  FileTileText,
  fileKindIcon,
  cn,
  TooltipIconButton,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  formatFileSize,
} from '@overture-os/ui';
import { useState, type FC, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { DownloadIcon, ImageIcon } from 'lucide-react';
import { z } from 'zod';
import { useStore } from 'zustand';
import { useAuiState, type AssistantState } from '@assistant-ui/react';
import { FileSummarySchema, type FileSummary } from '@overture-os/contracts';
import { useOpenFile } from '@/features/chat/open-file';
import { useShellServices } from '@/lib/shell/shell-services';
import { WORKSPACE_ID } from '@/lib/shell/panel-store';

/**
 * What a press on a file's tile or row does (file-preview FP-01, FP-03; MC-1): an image or a text opens its panel tab,
 * a PDF a new browser tab — a button named for where it goes — and any other file stays the download link.
 */
export const FileOpenTarget: FC<{
  file: FileSummary;
  threadId: string;
  className: string;
  children: ReactNode;
}> = ({ file, threadId, className, children }) => {
  const t = useTranslations('chat.files');
  const tFormats = useTranslations('formats');
  const { panel } = useShellServices();
  const panelOpen = useStore(panel, (s) => s.open);
  const { routeOf, open, download } = useOpenFile();
  const route = routeOf(file);
  if (route === 'download')
    return (
      <FileDownload
        href={fileContentUrl(file.id)}
        download={download}
        file={file}
        className={className}
      >
        {children}
      </FileDownload>
    );
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={t(
                route === 'panel' ? 'openInPanel' : 'openInNewTab',
                {
                  name: file.name,
                },
              )}
              aria-controls={
                route === 'panel' && panelOpen ? WORKSPACE_ID : undefined
              }
              onClick={(event) => open(threadId, file, event.currentTarget)}
              className={cn('text-start', className)}
            />
          }
        >
          {children}
        </TooltipTrigger>
        <TooltipContent side="top">
          {t('tooltip', {
            name: file.name,
            size: formatFileSize(tFormats, file.size),
          })}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};

const ROW_CLASS =
  'group hover:bg-state-hover flex min-h-12 items-center gap-2 rounded-md px-2 py-1.5 max-md:min-h-14';

/**
 * A row of the view «Files» (conversation-file.md, variant «List row»; CF-08, file-preview FP-03): a 32 px thumbnail
 * of an image or the kind icon, the name and «{size} · {who} · {time}». The row of an image, a PDF or a text opens it
 * and its download icon is a button of its own; the row of any other file downloads it, the icon only marking that.
 */
export const FileListRow: FC<{
  file: FileSummary;
  threadId: string;
  info: string;
}> = ({ file, threadId, info }) => {
  const t = useTranslations('chat.files.card');
  const { routeOf, download } = useOpenFile();
  const [previewFailed, setPreviewFailed] = useState(false);
  const preview = file.kind === 'image' && !previewFailed;
  const text = (
    <FileTileText
      icon={file.kind === 'image' ? ImageIcon : fileKindIcon(file.name)}
      name={file.name}
      info={info}
      lead={
        preview ? (
          // The file's address on the API: next/image cannot fetch it with the session.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={fileContentUrl(file.id)}
            alt=""
            onError={() => setPreviewFailed(true)}
            className="size-8 shrink-0 rounded-md object-cover"
          />
        ) : undefined
      }
    />
  );
  if (routeOf(file) === 'download')
    return (
      <FileOpenTarget file={file} threadId={threadId} className={ROW_CLASS}>
        {text}
        <DownloadIcon
          aria-hidden
          className="text-subtle-foreground group-hover:text-foreground size-4 shrink-0"
        />
      </FileOpenTarget>
    );
  return (
    <div className="flex items-center gap-1">
      <FileOpenTarget
        file={file}
        threadId={threadId}
        className={cn(ROW_CLASS, 'min-w-0 flex-1')}
      >
        {text}
      </FileOpenTarget>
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

const MessageFilesSchema = z.array(FileSummarySchema);
const NO_MESSAGE_FILES: readonly FileSummary[] = [];

/** The raw `FeedMessageMeta.files` of the message: the selector returns the stored value, so it stays stable. */
const messageFilesOf = (s: AssistantState): unknown =>
  s.message.metadata.custom['files'];

/** The files of a user's message or a task (`FeedMessageMeta.files`); none for any other message. */
export function useMessageFiles(): readonly FileSummary[] {
  const files = MessageFilesSchema.safeParse(useAuiState(messageFilesOf));
  return files.success ? files.data : NO_MESSAGE_FILES;
}
