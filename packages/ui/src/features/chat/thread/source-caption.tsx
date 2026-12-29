'use client';

import { useLocale, useTranslations } from 'use-intl';
import { LanguageSchema } from '@overture-os/contracts';
import { useAuiState } from '@assistant-ui/react';
import { sourceCaption } from '../../../source-caption';
import { useFeedSelector } from '../feed/feed-context';

export const useSourceCaption = (): string | null => {
  const t = useTranslations('chat');
  const locale = LanguageSchema.parse(useLocale());
  const inAgentChat = useFeedSelector(
    (state) => state.view?.kind === 'agent',
    false,
  );
  return useAuiState((s) =>
    sourceCaption(t, locale, s.message.metadata.custom, inAgentChat),
  );
};
