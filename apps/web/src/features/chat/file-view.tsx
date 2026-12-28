'use client';

import { fileContentUrl } from '@overture-os/client';
import { FileView as SharedFileView } from '@overture-os/ui';
import type { FileSummary } from '@overture-os/contracts';
import type { ComponentProps } from 'react';
import { DocumentMarkdown } from '@/features/chat/content/document-markdown';
import { useFileDownload } from '@/features/chat/open-file';
import { logger } from '@/lib/logger';

function shown({ id: fileId, kind, size }: FileSummary) {
  logger.info('[web-files] file shown', { fileId, kind, size });
}

function failed({ id: fileId, kind, size }: FileSummary) {
  logger.warn('[web-files] picture did not load', { fileId, kind, size });
}

export function FileView(
  props: Omit<
    ComponentProps<typeof SharedFileView>,
    'download' | 'renderMarkdown' | 'src' | 'onShown' | 'onImageError'
  >,
) {
  return (
    <SharedFileView
      {...props}
      download={useFileDownload()}
      src={fileContentUrl(props.shown.file.id)}
      onShown={shown}
      onImageError={failed}
      renderMarkdown={(text) => <DocumentMarkdown text={text} />}
    />
  );
}
