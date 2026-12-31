'use client';

import { useAuiState } from '@assistant-ui/react';
import { useTranslations } from 'use-intl';

import { useAssistant } from '../../../lib/shell/use-assistant';

/** The greeting of a conversation without messages: the assistant's names it, any new one asks how to help. */
export function ShellWelcome() {
  const t = useTranslations('shell.welcome');
  const assistant = useAssistant();
  const remoteId = useAuiState((s) => s.threadListItem.remoteId);
  const own = assistant !== null && assistant.threadId === remoteId;
  return (
    <div className="mb-6 flex flex-col items-center gap-2 px-2 text-center max-md:my-auto">
      <p className="animate-in fade-in slide-in-from-bottom-2 fill-mode-both text-display duration-300 ease-(--ease-out)">
        {own ? assistant.name : t('title')}
      </p>
      <p className="text-muted-foreground animate-in fade-in slide-in-from-bottom-2 fill-mode-both text-body duration-300 ease-(--ease-out) [animation-delay:80ms]">
        {t(own ? 'assistantHint' : 'hint')}
      </p>
    </div>
  );
}
