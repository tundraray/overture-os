'use client';
import {
  Fragment,
  useEffect,
  useId,
  useState,
  type FC,
  type ReactNode,
  type Ref,
} from 'react';
import { useTranslations } from 'use-intl';
import {
  AlertCircleIcon,
  FileCodeIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  ImageIcon,
  XIcon,
  type LucideIcon,
} from 'lucide-react';
import type { FileSummary } from '@overture-os/contracts';
import type { ComposerAttachment } from '@overture-os/client';
import { formatFileSize } from './formats';
import { TooltipIconButton } from './tooltip-icon-button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from './tooltip';
import { cn } from './utils';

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
  const extension = fileExtension(name).toLowerCase();
  return (
    (Object.hasOwn(KIND_OF_EXTENSION, extension)
      ? KIND_OF_EXTENSION[extension]
      : undefined) ?? 'other'
  );
}

/** The icon of the file's kind (Anatomy 2), the same on a tile, a card and a list row. */
export const fileKindIcon = (name: string): LucideIcon =>
  KIND_ICON[fileKind(name)];

/** An object URL of the file for its preview, released when the tile goes. */
export function useObjectUrl(file: Blob | undefined): string | undefined {
  const [entry, setEntry] = useState<{ file: Blob; url: string }>();
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    // The URL's lifetime straddles commit: creating and revoking it both belong to the effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEntry({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return entry && entry.file === file ? entry.url : undefined;
}

/** The name on one line, cut in the middle so the extension always shows (Anatomy 3). */
export const FileName: FC<{ name: string; className?: string }> = ({
  name,
  className = 'text-ui',
}) => {
  const { base, extension } = splitName(name);
  return (
    <span className={cn('text-foreground flex min-w-0', className)}>
      <span className="truncate">{base}</span>
      <span className="shrink-0">{extension}</span>
    </span>
  );
};

/** The kind icon, the name and the line about the file of a file tile (Anatomy 2–4). */
export const FileTileText: FC<{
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
      <span id={infoId} className="text-muted-foreground text-caption">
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
  tile: ComposerAttachment;
  onRemove: () => void;
  removeRef: Ref<HTMLButtonElement>;
}> = ({ tile, onRemove, removeRef }) => {
  const t = useTranslations('chat.composer.files');
  const tFormats = useTranslations('formats');
  const infoId = useId();
  // A saved draft has no file bytes. Its uploaded summary carries the size.
  const { name, size } = tile.status === 'uploaded' ? tile.summary : tile.file;
  const kind = fileKind(name);
  const [previewFailed, setPreviewFailed] = useState(false);
  const thumbnail = kind === 'image' && !previewFailed;
  const preview = useObjectUrl(thumbnail ? tile.file : undefined);
  const failed = tile.status === 'failed';
  const info =
    tile.status === 'uploading'
      ? tile.progress === null
        ? t('uploadingPending')
        : t('uploading', { progress: tile.progress })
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
            className={cn(
              'bg-muted-foreground block h-full',
              tile.progress === null && 'animate-pulse',
            )}
            style={{
              width: tile.progress === null ? undefined : `${tile.progress}%`,
            }}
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

/** Downloads use a real link in the browser and the system save dialog in Desktop. */
export const FileDownload: FC<{
  file: FileSummary;
  href?: string;
  download: (file: FileSummary) => void;
  className: string;
  children: ReactNode;
}> = ({ file, href, download, className, children }) => {
  const t = useTranslations('chat.files');
  const tFormats = useTranslations('formats');
  const size = formatFileSize(tFormats, file.size);
  const label = t('download', { name: file.name, size });
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          className={className}
          aria-label={label}
          onClick={(event) => {
            event.preventDefault();
            download(file);
          }}
          render={href ? <a href={href} /> : <button type="button" />}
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

export function MessageAttachments({
  files,
  renderImage,
  renderFile,
}: {
  files: readonly FileSummary[];
  renderImage: (file: FileSummary) => ReactNode;
  renderFile: (
    file: FileSummary,
    props: { className: string; children: ReactNode },
  ) => ReactNode;
}) {
  const t = useTranslations('formats');
  if (files.length === 0) return null;
  return (
    <div className="flex max-w-full flex-wrap items-start justify-end gap-2">
      {files.map((file) => {
        if (file.kind === 'image')
          return <Fragment key={file.id}>{renderImage(file)}</Fragment>;
        const props = {
          className:
            'bg-surface-recessed hover:bg-state-hover relative flex h-14 max-w-60 min-w-40 shrink-0 items-center gap-2 overflow-hidden rounded-lg border px-3',
          children: (
            <FileTileText
              icon={fileKindIcon(file.name)}
              name={file.name}
              info={formatFileSize(t, file.size)}
            />
          ),
        };
        return <Fragment key={file.id}>{renderFile(file, props)}</Fragment>;
      })}
    </div>
  );
}
