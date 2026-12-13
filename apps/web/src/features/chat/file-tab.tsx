'use client';

import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { DownloadIcon, InfoIcon, Maximize2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ThreadFile } from '@overture-os/contracts';
import { DocumentMarkdown } from '@/features/chat/cards/notepad-document';
import { FileName } from '@/features/chat/conversation-file';
import { EnlargedImage } from '@/features/chat/enlarged-image';
import { useFileDownload } from '@/features/chat/open-file';
import { useFileLine } from '@/features/chat/files-tab';
import {
  TEXT_PREVIEW_BYTES,
  threadFileUrl,
} from '@/features/chat/threads-api-client';
import { useShellServices } from '@/lib/shell/shell-services';
import type { PanelTab } from '@/lib/shell/panel-store';
import { TabClosed, TabLoading } from '@/components/tab-state';
import { Button } from '@/components/ui/button';
import { useResource } from '@/hooks/use-resource';
import { formatFileSize } from '@/i18n/formats';
import { logger } from '@/lib/logger';

type FileTabParams = Extract<PanelTab, { kind: 'file' }>;

/** What the tab shows: the file's line from the conversation's list and, for a text, its first 200 KB. */
type FilePreview = { file: ThreadFile; text: string | null };

/**
 * The tab of a conversation file (file-preview KD-4, FP-04, FP-05): the conversation's list gives the file's line, then
 * an image shows from its download address and a text from its first 200 KB. A file the list lacks, or of a kind the
 * panel does not show, reads as `null` — the same failure as a failed read (KD-6).
 */
export function FileTab({
  tab,
  onClose,
}: {
  tab: FileTabParams;
  onClose: () => void;
}) {
  const t = useTranslations('chat.files');
  const tFormats = useTranslations('formats');
  const { apiClient } = useShellServices();
  const download = useFileDownload();
  const lineOf = useFileLine();
  const { threadId, fileId } = tab;
  const preview = useResource<FilePreview | null>(
    async () => {
      const { files } = await apiClient.listThreadFiles(threadId);
      const file = files.find((one) => one.id === fileId);
      if (file === undefined) return null;
      if (file.kind === 'image') return { file, text: null };
      if (file.kind !== 'text') return null;
      return {
        file,
        text: await apiClient.readThreadFileText(threadId, fileId),
      };
    },
    `${threadId}:${fileId}`,
    'files',
  );
  const [image, setImage] = useState<'loading' | 'loaded' | 'failed'>(
    'loading',
  );
  const [enlarged, setEnlarged] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const enlarge = (event: MouseEvent<HTMLElement>): void => {
    opener.current = event.currentTarget;
    setEnlarged(true);
  };
  const data = preview.data;
  const missing = preview.status === 'ready' && data === null;
  const imageFailed = image === 'failed';
  const failed = imageFailed || missing || preview.status === 'error';
  const shown = data != null && (data.text !== null || image === 'loaded');
  const kind = data?.file.kind;
  const size = data?.file.size;

  // The file's id, conversation, kind and size, never its content (NFR-02). A failed read useResource logs itself.
  useEffect(() => {
    if (shown)
      logger.info('[web-files] file opened in the panel', {
        threadId,
        fileId,
        kind,
        size,
      });
  }, [shown, threadId, fileId, kind, size]);
  useEffect(() => {
    if (missing || imageFailed)
      logger.warn('[web-files] file tab failed', {
        threadId,
        fileId,
        kind,
        size,
        imageFailed,
      });
  }, [missing, imageFailed, threadId, fileId, kind, size]);

  if (failed) return <TabClosed text={t('openFailed')} onClose={onClose} />;
  if (data == null) return <TabLoading label={t('tab.opening')} />;
  const { file, text } = data;
  const truncated = text !== null && file.size > TEXT_PREVIEW_BYTES;
  const note = truncated ? (
    <p className="text-muted-foreground flex items-start gap-1 text-caption">
      <InfoIcon aria-hidden className="mt-px size-3.5 shrink-0" />
      {t('tab.truncated', {
        size: formatFileSize(tFormats, file.size),
      })}
    </p>
  ) : null;
  return (
    <>
      {text === null && image === 'loading' && (
        <TabLoading label={t('tab.opening')} />
      )}
      <article
        aria-label={t('tab.name', { name: file.name })}
        hidden={text === null && image === 'loading'}
        className="flex flex-col gap-1"
      >
        <h2 title={file.name} className="min-w-0">
          <FileName name={file.name} className="text-heading font-semibold" />
        </h2>
        <p className="text-muted-foreground text-caption">{lineOf(file)}</p>
        <div className="flex items-center gap-1 py-2">
          {text === null && (
            <Button variant="ghost" size="sm" onClick={enlarge}>
              <Maximize2 aria-hidden className="size-3.5" />
              {t('tab.enlarge')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => download(threadId, file)}
          >
            <DownloadIcon aria-hidden className="size-3.5" />
            {t('card.download')}
          </Button>
        </div>
        {text === null ? (
          <>
            {/* A press on the picture enlarges it, as «Enlarge» does (conversation-file, part 11). */}
            <button
              type="button"
              aria-label={t('tab.enlargeLabel', { name: file.name })}
              onClick={enlarge}
              className="focus-visible:ring-ring max-w-full cursor-zoom-in self-start rounded-md outline-none focus-visible:ring-2"
            >
              {/* The file's address on the API: next/image cannot fetch it with the session. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={threadFileUrl(threadId, file.id)}
                alt={file.name}
                onLoad={() => setImage('loaded')}
                onError={() => setImage('failed')}
                className="block h-auto max-w-full rounded-md border"
              />
            </button>
            <EnlargedImage
              open={enlarged}
              onOpenChange={setEnlarged}
              name={file.name}
              src={threadFileUrl(threadId, file.id)}
              opener={() => opener.current}
              onDownload={() => download(threadId, file)}
            />
          </>
        ) : (
          <div className="flex flex-col gap-3">
            {note}
            <div
              role="region"
              tabIndex={0}
              aria-label={t('tab.text', { name: file.name })}
              className="focus-visible:ring-ring rounded-md outline-none focus-visible:ring-2"
            >
              {/\.md$/i.test(file.name) ? (
                <DocumentMarkdown text={text} />
              ) : (
                // One text node: React escapes it whole, so HTML and SVG show as their source (KD-7).
                <pre className="text-foreground font-mono text-code break-words whitespace-pre-wrap">
                  {text}
                </pre>
              )}
            </div>
            {note}
          </div>
        )}
      </article>
    </>
  );
}
