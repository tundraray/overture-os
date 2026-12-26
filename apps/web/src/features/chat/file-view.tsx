'use client';

import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { InfoIcon, Maximize2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { FileSummary } from '@overture-os/contracts';
import { DocumentMarkdown } from '@/features/chat/content/document-markdown';
import { EnlargedImage } from '@/features/chat/enlarged-image';
import { useFileDownload } from '@/features/chat/open-file';
import {
  fileContentUrl,
  TEXT_PREVIEW_BYTES,
} from '@/features/chat/threads-api-client';
import { TabLoading } from '@/components/tab-state';
import { Button } from '@/components/ui/button';
import { formatFileSize } from '@/i18n/formats';
import { logger } from '@/lib/logger';

type ImageSize = { width: number; height: number };

/** What is shown of a file: a text by its first 200 KB, a picture by its address. */
type ShownFile = { file: FileSummary; text: string | null };

/**
 * A picture or a text whole: the line about the file, its actions and the contents. The conversation's tab and the
 * file's page show it alike; `heading` is the tab's name of the file, which a page has in its header.
 */
export function FileView({
  shown: { file, text },
  heading,
  line,
  actions,
  failure,
}: {
  shown: ShownFile;
  heading?: ReactNode;
  /** The line about the file; a picture's size in pixels is known once it has loaded. */
  line: (size: ImageSize | null) => string;
  /** After «Enlarge». */
  actions?: ReactNode;
  /** Stands in place of everything when the picture did not load. */
  failure: ReactNode;
}) {
  const t = useTranslations('chat.files');
  const [imageSize, setImageSize] = useState<ImageSize | null>(null);
  const [failed, setFailed] = useState(false);
  const loading = text === null && imageSize === null;
  const { id: fileId, kind, size } = file;

  // The file's id, kind and size, never its contents.
  useEffect(() => {
    if (!loading) logger.info('[web-files] file shown', { fileId, kind, size });
  }, [loading, fileId, kind, size]);

  if (failed) return failure;
  return (
    <>
      {loading && <TabLoading label={t('tab.opening')} />}
      <article
        aria-label={t('tab.name', { name: file.name })}
        hidden={loading}
        className="flex flex-col gap-1"
      >
        {heading}
        <p className="text-muted-foreground text-caption">{line(imageSize)}</p>
        {text === null ? (
          <Picture
            file={file}
            actions={actions}
            onLoad={setImageSize}
            onError={() => {
              logger.warn('[web-files] picture did not load', {
                fileId,
                kind,
                size,
              });
              setFailed(true);
            }}
          />
        ) : (
          <>
            {actions !== undefined && (
              <div className="flex items-center gap-1 py-2">{actions}</div>
            )}
            <FileText file={file} text={text} />
          </>
        )}
      </article>
    </>
  );
}

function Picture({
  file,
  actions,
  onLoad,
  onError,
}: {
  file: FileSummary;
  actions: ReactNode;
  onLoad: (size: ImageSize) => void;
  onError: () => void;
}) {
  const t = useTranslations('chat.files.tab');
  const download = useFileDownload();
  const [enlarged, setEnlarged] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const enlarge = (event: MouseEvent<HTMLElement>): void => {
    opener.current = event.currentTarget;
    setEnlarged(true);
  };
  const src = fileContentUrl(file.id);
  return (
    <>
      <div className="flex items-center gap-1 py-2">
        <Button variant="ghost" size="sm" onClick={enlarge}>
          <Maximize2 aria-hidden className="size-3.5" />
          {t('enlarge')}
        </Button>
        {actions}
      </div>
      {/* A press on the picture enlarges it, as «Enlarge» does. */}
      <button
        type="button"
        aria-label={t('enlargeLabel', { name: file.name })}
        onClick={enlarge}
        className="focus-visible:ring-ring max-w-full cursor-zoom-in self-start rounded-md outline-none focus-visible:ring-2"
      >
        {/* The file's address on the API: next/image cannot fetch it with the session. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={file.name}
          onLoad={({ currentTarget }) =>
            onLoad({
              width: currentTarget.naturalWidth,
              height: currentTarget.naturalHeight,
            })
          }
          onError={onError}
          className="block h-auto max-w-full rounded-md border"
        />
      </button>
      <EnlargedImage
        open={enlarged}
        onOpenChange={setEnlarged}
        name={file.name}
        src={src}
        opener={() => opener.current}
        onDownload={() => download(file)}
      />
    </>
  );
}

function FileText({ file, text }: { file: FileSummary; text: string }) {
  const t = useTranslations('chat.files.tab');
  const tFormats = useTranslations('formats');
  const note =
    file.size > TEXT_PREVIEW_BYTES ? (
      <p className="text-muted-foreground flex items-start gap-1 text-caption">
        <InfoIcon aria-hidden className="mt-px size-3.5 shrink-0" />
        {t('truncated', { size: formatFileSize(tFormats, file.size) })}
      </p>
    ) : null;
  return (
    <div className="flex flex-col gap-3">
      {note}
      <div
        role="region"
        tabIndex={0}
        aria-label={t('text', { name: file.name })}
        className="focus-visible:ring-ring rounded-md outline-none focus-visible:ring-2"
      >
        {/\.md$/i.test(file.name) ? (
          <DocumentMarkdown text={text} />
        ) : (
          // One text node: React escapes it whole, so HTML and SVG show as their source.
          <pre className="text-foreground font-mono text-code break-words whitespace-pre-wrap">
            {text}
          </pre>
        )}
      </div>
      {note}
    </div>
  );
}
