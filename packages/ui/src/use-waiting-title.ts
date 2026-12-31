'use client';

import { useLocale, useMessages, useTranslations } from 'use-intl';

import { waitingTitleOf, type FeedView } from '@overture-os/client';
import { LanguageSchema, type Confirmation } from '@overture-os/contracts';

import { agentDescription } from './builtin-name';
import { useConversationName, useIsAssistant } from './lib/shell/use-assistant';
import { builtinToolLabels } from './tool-labels';
import type { WaitingAsker } from './waiting-title';

/** `view` — the feed the decision waits in. */
export function useWaitingTitle(decision: Confirmation, view: FeedView | null) {
  const title = waitingTitleOf(decision, view);
  const t = useTranslations();
  const { tools } = useMessages();
  if (typeof title === 'string') return title;
  if ('builtinTool' in title) {
    return (
      builtinToolLabels(tools, title.builtinTool)?.title ?? title.builtinTool
    );
  }

  return t(title.message, title.values);
}

/** Who asks for the decision; `byChat` — the root of the conversation does. */
export function useWaitingAsker(
  decision: Confirmation,
  byChat: boolean,
): WaitingAsker {
  const locale = LanguageSchema.parse(useLocale());
  const isAssistant = useIsAssistant(decision.agentId);
  const conversationName = useConversationName();
  return {
    who: byChat ? (isAssistant ? 'assistant' : 'chat') : 'agent',
    name: conversationName({ id: decision.agentId, title: null }),
    description: agentDescription(decision, locale),
  };
}
