import { useTranslations } from 'next-intl';

/**
 * TH-02: the greeting of an empty thread (the default `Welcome` of `Thread`), Display 20 / 28 centred in the column;
 * it rises 8 px over 300 ms, the hint 80 ms later. The suggestions TH-03 sit under the composer.
 */
export function ShellWelcome() {
  const t = useTranslations('shell.welcome');
  return (
    <div className="mb-6 flex flex-col items-center gap-2 px-2 text-center max-md:my-auto">
      <p className="animate-in fade-in slide-in-from-bottom-2 fill-mode-both text-xl font-semibold tracking-[-0.01em] duration-300 ease-(--ease-out)">
        {t('title')}
      </p>
      <p className="text-muted-foreground animate-in fade-in slide-in-from-bottom-2 fill-mode-both text-sm duration-300 ease-(--ease-out) [animation-delay:80ms]">
        {t('hint')}
      </p>
    </div>
  );
}
