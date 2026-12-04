'use client';

import {
  useEffect,
  useId,
  useState,
  type FC,
  type ReactNode,
  type Ref,
} from 'react';
import { useTranslations } from 'next-intl';
import {
  AlertCircleIcon,
  DownloadIcon,
  FileCodeIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  ImageIcon,
  XIcon,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { useAuiState, type AssistantState } from '@assistant-ui/react';
import { FileSummarySchema, type FileSummary } from '@overture-os/contracts';
import type { ComposerFile } from '@/features/chat/composer-seed';
import { threadFileUrl } from '@/features/chat/threads-api-client';
import { useShellServices } from '@/features/shell/shell-actions';
import { formatFileSize } from '@/i18n/formats';
import { describeApiError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/** The five kinds of a conversation file (conversation-file.md, Anatomy 2), told by the name's extension. */
type FileKind = 'image' | 'table' | 'document' | 'code' | 'other';

const KIND_OF_EXTENSION: Record<string, FileKind> = {
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  bmp: 'image',
  svg: 'image',
  avif: 'image',
  csv: 'table',
  tsv: 'table',
  xlsx: 'table',
  xls: 'table',
  txt: 'document',
  md: 'document',
  log: 'document',
  pdf: 'document',
  docx: 'document',
  doc: 'document',
  json: 'code',
  yaml: 'code',
  yml: 'code',
  xml: 'code',
  html: 'code',
  css: 'code',
  js: 'code',
  ts: 'code',
  tsx: 'code',
  jsx: 'code',
  py: 'code',
  java: 'code',
  go: 'code',
  rs: 'code',
  sql: 'code',
  sh: 'code',
};

const KIND_ICON: Record<FileKind, LucideIcon> = {
  image: ImageIcon,
  table: FileSpreadsheetIcon,
  document: FileTextIcon,
  code: FileCodeIcon,
  other: FileIcon,
};

/** The name without and with its extension: «report.final», «.csv»; a name without a dot has no extension. */
function splitName(name: string): { base: string; extension: string } {
  const dot = name.lastIndexOf('.');
  return dot <= 0
    ? { base: name, extension: '' }
    : { base: name.slice(0, dot), extension: name.slice(dot) };
}

/** The extension of the name without its dot, «csv»; empty for a name without one. */
export function fileExtension(name: string): string {
  return splitName(name).extension.slice(1);
}

function fileKind(name: string): FileKind {
  return KIND_OF_EXTENSION[fileExtension(name).toLowerCase()] ?? 'other';
}

/** The icon of the file's kind (Anatomy 2), the same on a tile, a card and a list row. */
export const fileKindIcon = (name: string): LucideIcon =>
  KIND_ICON[fileKind(name)];

/** An object URL of the file for its preview, released when the tile goes. */
function useObjectUrl(file: File, wanted: boolean): string | undefined {
  const [entry, setEntry] = useState<{ file: File; url: string }>();
  useEffect(() => {
    if (!wanted) return;
    const url = URL.createObjectURL(file);
    // The URL's lifetime straddles commit: creating and revoking it both belong to the effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEntry({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file, wanted]);
  return entry?.file === file ? entry.url : undefined;
}

/** The name on one line, cut in the middle so the extension always shows (Anatomy 3). */
export const FileName: FC<{ name: string }> = ({ name }) => {
  const { base, extension } = splitName(name);
  return (
    <span className="text-foreground flex min-w-0 text-sm">
      <span className="truncate">{base}</span>
      <span className="shrink-0">{extension}</span>
    </span>
  );
};

/** The kind icon, the name and the line about the file of a file tile (Anatomy 2–4). */
const FileTileText: FC<{
  icon: LucideIcon;
  failed?: boolean;
  name: string;
  info: string;
  infoId?: string;
  className?: string;
  /** What stands in place of the kind icon: a list row's thumbnail. */
  lead?: ReactNode;
}> = ({ icon: Icon, failed = false, name, info, infoId, className, lead }) => (
  <>
    {lead ?? (
      <span className="bg-surface-recessed grid size-8 shrink-0 place-items-center rounded-md">
        <Icon
          aria-hidden
          className={cn(
            'size-4',
            failed ? 'text-destructive' : 'text-muted-foreground',
          )}
        />
      </span>
    )}
    <span className={cn('flex min-w-0 flex-1 flex-col', className)}>
      <FileName name={name} />
      <span id={infoId} className="text-muted-foreground text-xs">
        {info}
      </span>
    </span>
  </>
);

/**
 * A tile of the composer (conversation-file.md, variant «In the composer»): an image is its 56 px thumbnail, any
 * other file — or an image whose thumbnail did not load — a tile with the kind icon, the name and a line of size,
 * percent or failure. × stops the upload and removes the tile; a failed tile names the reason in its tooltip.
 */
export const ComposerFileTile: FC<{
  tile: ComposerFile;
  onRemove: () => void;
  removeRef: Ref<HTMLButtonElement>;
}> = ({ tile, onRemove, removeRef }) => {
  const t = useTranslations('chat.composer.files');
  const tFormats = useTranslations('formats');
  const infoId = useId();
  // A tile of a saved field has no bytes: its uploaded summary carries the size (composer-context KD-1).
  const { name, size } = tile.status === 'uploaded' ? tile.summary : tile.file;
  const kind = fileKind(name);
  const [previewFailed, setPreviewFailed] = useState(false);
  const preview = useObjectUrl(tile.file, kind === 'image' && !previewFailed);
  const thumbnail = kind === 'image' && !previewFailed;
  const failed = tile.status === 'failed';
  const info =
    tile.status === 'uploading'
      ? t('uploading', { progress: tile.progress })
      : failed
        ? t('failed')
        : formatFileSize(tFormats, size);
  const Icon = failed ? AlertCircleIcon : KIND_ICON[kind];

  const body = (
    <div
      role="group"
      aria-label={t('tile', { name, size: formatFileSize(tFormats, size) })}
      aria-describedby={infoId}
      className={cn(
        'bg-surface-recessed relative h-14 shrink-0 overflow-hidden rounded-lg border',
        thumbnail
          ? 'w-14'
          : 'flex max-w-60 min-w-40 items-center gap-2 px-3 max-[480px]:max-w-40',
        failed && 'border-destructive-border',
      )}
    >
      {thumbnail ? (
        <>
          {preview !== undefined && (
            // A local object URL: next/image cannot optimise it.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={preview}
              alt=""
              onError={() => setPreviewFailed(true)}
              className={cn(
                'size-full object-cover',
                tile.status === 'uploading' && 'opacity-60',
              )}
            />
          )}
          {failed && (
            <span className="bg-surface-scrim absolute inset-0 grid place-items-center">
              <AlertCircleIcon
                aria-hidden
                className="text-destructive size-4"
              />
            </span>
          )}
          <span id={infoId} className="sr-only">
            {info}
          </span>
        </>
      ) : (
        <FileTileText
          icon={Icon}
          failed={failed}
          name={name}
          info={info}
          infoId={infoId}
          className="pe-4"
        />
      )}
      {tile.status === 'uploading' && (
        <span
          aria-hidden
          className="bg-border absolute inset-x-0 bottom-0 h-0.5"
        >
          <span
            className="bg-muted-foreground block h-full"
            style={{ width: `${tile.progress}%` }}
          />
        </span>
      )}
      <TooltipIconButton
        ref={removeRef}
        tooltip={t('remove', { name })}
        aria-label={t('remove', { name })}
        type="button"
        variant="outline"
        side="top"
        onClick={onRemove}
        className="bg-background absolute end-1 top-1 size-5 rounded-full touch:size-5 p-0 after:absolute max-md:after:-inset-1.5"
      >
        <XIcon className="size-3" />
      </TooltipIconButton>
    </div>
  );

  if (!failed) return body;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger render={body} />
        <TooltipContent side="top">
          {t('uploadFailed', { name })}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};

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
 * The link that downloads a conversation file, with the name and size in its tooltip (MC-5): the press is caught and
 * downloads the file under its name; the address stays a link, so it opens in a new tab too.
 */
const FileDownloadLink: FC<{
  file: FileSummary;
  threadId: string;
  className: string;
  children: ReactNode;
}> = ({ file, threadId, className, children }) => {
  const t = useTranslations('chat.files');
  const tFormats = useTranslations('formats');
  const download = useFileDownload();
  const size = formatFileSize(tFormats, file.size);
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={
            <a
              href={threadFileUrl(threadId, file.id)}
              aria-label={t('download', { name: file.name, size })}
              onClick={(event) => {
                event.preventDefault();
                download(threadId, file);
              }}
              className={className}
            />
          }
        >
          {children}
        </TooltipTrigger>
        <TooltipContent side="top">
          {t('tooltip', { name: file.name, size })}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};

/**
 * A file of a sent message (conversation-file.md, variant «In a message»): an image is its preview fitted into
 * 240 × 160 px, any other file — or an image whose preview did not load («No preview») — a file tile with the name and
 * size. The whole tile is a link that downloads the file; the name is text, never markup.
 */
const MessageFileTile: FC<{ file: FileSummary; threadId: string }> = ({
  file,
  threadId,
}) => {
  const tFormats = useTranslations('formats');
  const [previewFailed, setPreviewFailed] = useState(false);
  const image = file.kind === 'image';
  const preview = image && !previewFailed;
  return (
    <FileDownloadLink
      file={file}
      threadId={threadId}
      className={cn(
        'relative shrink-0 overflow-hidden rounded-lg border',
        preview
          ? 'block after:pointer-events-none after:absolute after:inset-0 hover:after:bg-state-hover'
          : 'bg-surface-recessed hover:bg-state-hover flex h-14 max-w-60 min-w-40 items-center gap-2 px-3',
      )}
    >
      {preview ? (
        // The file's address on the API: next/image cannot fetch it with the session.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={threadFileUrl(threadId, file.id)}
          alt=""
          onError={() => setPreviewFailed(true)}
          className="block h-auto max-h-40 w-auto max-w-60 object-contain max-[480px]:max-w-50"
        />
      ) : (
        <FileTileText
          icon={image ? ImageIcon : fileKindIcon(file.name)}
          name={file.name}
          info={formatFileSize(tFormats, file.size)}
        />
      )}
    </FileDownloadLink>
  );
};

/**
 * A row of the view «Files» (conversation-file.md, variant «List row»; CF-08): a 32 px thumbnail of an image or the
 * kind icon, the name and «{size} · {who} · {time}», the download icon at the end. The whole row downloads the file.
 */
export const FileListRow: FC<{
  file: FileSummary;
  threadId: string;
  info: string;
}> = ({ file, threadId, info }) => {
  const [previewFailed, setPreviewFailed] = useState(false);
  const preview = file.kind === 'image' && !previewFailed;
  return (
    <FileDownloadLink
      file={file}
      threadId={threadId}
      className="group hover:bg-state-hover flex min-h-12 items-center gap-2 rounded-md px-2 py-1.5 max-md:min-h-14"
    >
      <FileTileText
        icon={file.kind === 'image' ? ImageIcon : fileKindIcon(file.name)}
        name={file.name}
        info={info}
        lead={
          preview ? (
            // The file's address on the API: next/image cannot fetch it with the session.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={threadFileUrl(threadId, file.id)}
              alt=""
              onError={() => setPreviewFailed(true)}
              className="size-8 shrink-0 rounded-md object-cover"
            />
          ) : undefined
        }
      />
      <DownloadIcon
        aria-hidden
        className="text-subtle-foreground group-hover:text-foreground size-4 shrink-0"
      />
    </FileDownloadLink>
  );
};

/** The files of a sent message or a subagent's task, wrapping, at the edge of the bubble (CF-06). */
export const MessageFiles: FC<{
  files: readonly FileSummary[];
  threadId: string;
}> = ({ files, threadId }) => (
  <div className="flex max-w-full flex-wrap justify-end gap-2">
    {files.map((file) => (
      <MessageFileTile key={file.id} file={file} threadId={threadId} />
    ))}
  </div>
);

const MessageFilesSchema = z.array(FileSummarySchema);
const NO_MESSAGE_FILES: readonly FileSummary[] = [];

/** The raw `FeedMessageMeta.files` of the message: the selector returns the stored value, so it stays stable. */
const messageFilesOf = (s: AssistantState): unknown =>
  s.message.metadata.custom['files'];

/** The files of an employee's message or a task (`FeedMessageMeta.files`); none for any other message. */
export function useMessageFiles(): readonly FileSummary[] {
  const files = MessageFilesSchema.safeParse(useAuiState(messageFilesOf));
  return files.success ? files.data : NO_MESSAGE_FILES;
}
