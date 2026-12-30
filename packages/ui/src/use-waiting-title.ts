'use client';
import { useMessages, useTranslations, useLocale } from 'use-intl';
import { LanguageSchema, type Confirmation } from '@overture-os/contracts';
import { toolCallLabels } from './tool-labels';
import { agentDescription } from './builtin-name';
import { waitingTitleOf } from '@overture-os/client';

export function useWaitingTitle(decision: Confirmation) {
  const title = waitingTitleOf(decision);
  const t = useTranslations();
  const { tools } = useMessages();
  if (typeof title === 'string') return title;
  if ('builtinTool' in title)
    return toolCallLabels(tools, {
      tool: title.builtinTool,
      server: null,
      actionTitle: title.title,
    }).title;
  return t(title.message, title.values);
}

export function useAgentDescription(decision: Confirmation) {
  return agentDescription(decision, LanguageSchema.parse(useLocale()));
}
