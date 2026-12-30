'use client';

import { useAuiState } from '@assistant-ui/react';
import { useLocale, useTranslations } from 'use-intl';

import { LanguageSchema, threadPath } from '@overture-os/contracts';

import { useAssistant } from '../../../lib/shell/use-assistant';
import { ShellLink } from '../../../shell-link';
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

/** The source of a message the user's assistant passed on: its current name, a link to its conversation. */
export function AssistantSource() {
  const t = useTranslations('chat');
  const assistant = useAssistant();
  if (assistant === null) return null;
  const { name, threadId } = assistant;
  return t.rich('caption.fromAssistant', {
    name,
    link: (chunks) => (
      <ShellLink
        href={threadPath(threadId)}
        className="hover:text-foreground underline underline-offset-2"
      >
        {chunks}
      </ShellLink>
    ),
  });
}
