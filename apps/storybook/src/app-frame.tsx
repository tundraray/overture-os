import { useTheme } from 'next-themes';
import { useEffect, useLayoutEffect, type ReactNode } from 'react';

import { uploadFile } from '@overture-os/client';
import type { Language, ThemeId } from '@overture-os/contracts';
import {
  paintTheme,
  Toaster,
  TooltipProvider,
  type AppPlatform,
} from '@overture-os/ui';

import { ThemeProvider } from '@/components/theme-provider';
import { catalogOf } from '@/i18n/catalog';
import { IntlProvider } from '@/i18n/intl-provider';
import { TestAppPlatform } from '@ui/testing/app-platform';

type Mode = 'light' | 'dark';

/** A press that would change the whole app: the theme shows at once, the rest does nothing here. */
const PLATFORM: Partial<AppPlatform> = {
  applyTheme: paintTheme,
  applyLanguage: () => undefined,
  signOut: () => Promise.resolve(),
  uploadFile,
};

/** Puts the toolbar's choice where the app's own mode switch puts it, so components read it from `useTheme`. */
function ModeChoice({ mode }: { mode: Mode }) {
  const { setTheme } = useTheme();
  useEffect(() => setTheme(mode), [mode, setTheme]);
  return null;
}

/** The page around every story, as the root layout of Web draws it, with the theme, mode and language of the toolbar. */
export function AppFrame({
  theme,
  mode,
  language,
  children,
}: {
  theme: ThemeId;
  mode: Mode;
  language: Language;
  children: ReactNode;
}) {
  useLayoutEffect(() => paintTheme(theme), [theme]);

  return (
    <ThemeProvider
      attribute="class"
      defaultTheme={mode}
      enableColorScheme
      disableTransitionOnChange
    >
      <ModeChoice mode={mode} />
      <IntlProvider
        locale={language}
        source="default"
        messages={catalogOf(language)}
      >
        <TestAppPlatform overrides={PLATFORM}>
          <TooltipProvider>{children}</TooltipProvider>
          <Toaster />
        </TestAppPlatform>
      </IntlProvider>
    </ThemeProvider>
  );
}
