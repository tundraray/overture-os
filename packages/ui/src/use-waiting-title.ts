'use client';
import { useMessages, useTranslations, useLocale } from 'use-intl';
import { LanguageSchema, type Confirmation } from '@overture-os/contracts';
import { builtinToolLabels } from './tool-labels';
import { agentDescription } from './builtin-name';
import { waitingTitleOf, type FeedView } from '@overture-os/client';

/** `view` — the feed the decision waits in. */
export function useWaitingTitle(decision: Confirmation, view: FeedView | null) {
  const title = waitingTitleOf(decision, view);
  const t = useTranslations();
  const { tools } = useMessages();
  if (typeof title === 'string') return title;
  if ('builtinTool' in title)
    return (
      builtinToolLabels(tools, title.builtinTool)?.title ?? title.builtinTool
    );
  return t(title.message, title.values);
}

export function useAgentDescription(decision: Confirmation) {
  return agentDescription(decision, LanguageSchema.parse(useLocale()));
}
