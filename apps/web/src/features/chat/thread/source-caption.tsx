'use client';

import { sourceCaption } from '@overture-os/ui';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { useLocale, useTranslations } from 'next-intl';
import { useAuiState } from '@assistant-ui/react';

export const useSourceCaption = (): string | null => {
  const t = useTranslations('chat');
  const locale = useLocale();
  const inAgentChat = useFeedSelector(
    (state) => state.view?.kind === 'agent',
    false,
  );
  return useAuiState((s) =>
    sourceCaption(t, locale, s.message.metadata.custom, inAgentChat),
  );
};
