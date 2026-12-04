'use client';

import { useTranslations } from 'next-intl';
import { CompactCard, type OpenCard } from '@/features/chat/cards/compact-card';
import { fileExtension, fileKindIcon } from '@/features/chat/conversation-file';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import {
  feedThreadIdOf,
  type FilePartData,
} from '@/features/chat/feed/to-feed';
import { formatFileSize } from '@/i18n/formats';

/**
 * The file an agent saved, in the feed (compact-card.md, «Файл»; conversation-files CF-07): its kind icon, name and
 * «{size} · {EXTENSION}», and «Скачать» from the feed's conversation — the file has no tab.
 */
export function FileCompact({
  data,
}: {
  data: FilePartData;
  onOpen: OpenCard;
}) {
  const t = useTranslations('chat.files.card');
  const tFormats = useTranslations('formats');
  const threadId = useFeedSelector((state) => feedThreadIdOf(state.view), null);
  const { file } = data;
  const size = formatFileSize(tFormats, file.size);
  const extension = fileExtension(file.name);
  const line =
    extension === ''
      ? t('lineNoExtension', { size })
      : t('line', { size, extension: extension.toUpperCase() });
  const Icon = fileKindIcon(file.name);
  return threadId === null ? (
    <CompactCard Icon={Icon} name={file.name} line={line} onOpen={null} />
  ) : (
    <CompactCard
      Icon={Icon}
      name={file.name}
      line={line}
      download={{ file, threadId }}
    />
  );
}
