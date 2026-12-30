'use client';
import { useMessages, useTranslations, useLocale } from 'use-intl';
import { LanguageSchema, type Confirmation } from '@overture-os/contracts';
import { builtinToolLabels } from './tool-labels';
import { agentDescription } from './builtin-name';
import { waitingTitleOf } from '@overture-os/client';
import { useConversationName, useIsAssistant } from './lib/shell/use-assistant';
import type { WaitingAsker } from './waiting-title';

export function useWaitingTitle(decision: Confirmation) {
  const title = waitingTitleOf(decision);
  const t = useTranslations();
  const { tools } = useMessages();
  if (typeof title === 'string') return title;
  if ('builtinTool' in title)
    return (
      builtinToolLabels(tools, title.builtinTool)?.title ?? title.builtinTool
    );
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
