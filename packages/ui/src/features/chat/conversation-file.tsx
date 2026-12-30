'use client';

import { useAuiState, type AssistantState } from '@assistant-ui/react';
import { type FC, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';
import { useStore } from 'zustand';

import { fileContentUrl, WORKSPACE_ID } from '@overture-os/client';
import { FileSummarySchema, type FileSummary } from '@overture-os/contracts';

import { FileDownload } from '../../conversation-file';
import { ConversationFileRow } from '../../conversation-files';
import { formatFileSize } from '../../formats';
import { useShellServices } from '../../lib/shell/shell-services';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../../tooltip';
import { cn } from '../../utils';

import { useOpenFile } from './open-file';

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

export const FileListRow: FC<{
  file: FileSummary;
  threadId: string;
  info: string;
}> = ({ file, threadId, info }) => {
  const { routeOf, download } = useOpenFile();
  return (
    <ConversationFileRow
      file={file}
      info={info}
      previewSrc={file.kind === 'image' ? fileContentUrl(file.id) : undefined}
      separateDownload={routeOf(file) !== 'download'}
      download={download}
      renderTarget={(className, children) => (
        <FileOpenTarget file={file} threadId={threadId} className={className}>
          {children}
        </FileOpenTarget>
      )}
    />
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
