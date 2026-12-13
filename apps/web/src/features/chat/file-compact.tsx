'use client';

import { useTranslations } from 'next-intl';
import type { FileSummary } from '@overture-os/contracts';
import { CompactCard } from '@/features/chat/cards/compact-card';
import { fileExtension, fileKindIcon } from '@/features/chat/conversation-file';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { feedThreadIdOf } from '@/features/chat/feed/to-feed';
import { useOpenFile } from '@/features/chat/open-file';
import { formatFileSize } from '@/i18n/formats';

/**
 * The file an agent saved, in the feed (compact-card.md, «Файл»; conversation-files CF-07): its kind icon, name and
 * «{size} · {EXTENSION}», and «Скачать» from the feed's conversation; an image, a PDF or a text also gets «Открыть»,
 * which opens it by its kind (file-preview FP-02). It stands right after the call that saved the file (chat-aui-model
 * KD-5) and opens the file itself.
 */
export function FileCompact({ file }: { file: FileSummary }) {
  const t = useTranslations('chat.files.card');
  const tFiles = useTranslations('chat.files');
  const { routeOf, open } = useOpenFile();
  const tFormats = useTranslations('formats');
  const threadId = useFeedSelector((state) => feedThreadIdOf(state.view), null);
  const size = formatFileSize(tFormats, file.size);
  const extension = fileExtension(file.name);
  const line =
    extension === ''
      ? t('lineNoExtension', { size })
      : t('line', { size, extension: extension.toUpperCase() });
  const Icon = fileKindIcon(file.name);
  if (threadId === null)
    return (
      <CompactCard Icon={Icon} name={file.name} line={line} onOpen={null} />
    );
  const route = routeOf(file);
  return route === 'download' ? (
    <CompactCard
      Icon={Icon}
      name={file.name}
      line={line}
      download={{ file, threadId }}
    />
  ) : (
    <CompactCard
      Icon={Icon}
      name={file.name}
      line={line}
      download={{ file, threadId }}
      onOpen={(button) => open(threadId, file, button)}
      opensInPanel={route === 'panel'}
      openLabel={
        route === 'newTab'
          ? tFiles('openInNewTab', { name: file.name })
          : undefined
      }
    />
  );
}
