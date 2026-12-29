'use client';

import { useTranslations } from 'use-intl';

/** The greeting of a new conversation. */
export function ShellWelcome() {
  const t = useTranslations('shell.welcome');
  return (
    <div className="mb-6 flex flex-col items-center gap-2 px-2 text-center max-md:my-auto">
      <p className="animate-in fade-in slide-in-from-bottom-2 fill-mode-both text-display duration-300 ease-(--ease-out)">
        {t('title')}
      </p>
      <p className="text-muted-foreground animate-in fade-in slide-in-from-bottom-2 fill-mode-both text-body duration-300 ease-(--ease-out) [animation-delay:80ms]">
        {t('hint')}
      </p>
    </div>
  );
}
