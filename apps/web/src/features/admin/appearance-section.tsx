'use client';

import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';

import type { ThemeId } from '@overture-os/contracts';
import {
  DataTable,
  describeRefusal,
  isThemeId,
  PageHeader,
  resourceTableState,
  ThemePicker,
  useAdminTitles,
  useShellServices,
  type ThemeChoice,
} from '@overture-os/ui';

import { adminApi } from '@/features/admin/admin-api';
import { useResource } from '@/hooks/use-resource';
import { logger } from '@/lib/logger';
import { chooseTheme } from '@/lib/theme';

const LOG_EVENT = 'admin: appearance settings';

/**
 * "Appearance": the organisation's theme with the theme-picker's organization variant,
 * saved on choice. After the answer — "Saved", the organisation's theme in the store and, while the
 * administrator has no own theme, on his page too; a refusal returns the check and shows the refusal with the server's words.
 */
export function AppearanceSection() {
  const titles = useAdminTitles();
  const t = useTranslations('admin.appearance');
  const tCommon = useTranslations('common');
  const tErrors = useTranslations('errors');
  const { currentUser } = useShellServices();
  const headingId = useId();
  const settings = useResource(adminApi.appearance.get, 'admin:appearance');
  /** The theme the last answered save left on the server, over the first read. */
  const [saved, setSaved] = useState<ThemeId | null>(null);
  /** The last choice while its save is in flight. */
  const [pending, setPending] = useState<ThemeId | null>(null);
  const [error, setError] = useState<ReactNode>(null);
  const latestChoice = useRef(0);
  const data = settings.data;

  const choose = async (theme: ThemeId): Promise<void> => {
    const order = ++latestChoice.current;
    setPending(theme);
    setError(null);

    try {
      const after = await adminApi.appearance.save({ theme });
      logger.info(`${LOG_EVENT}: saved`, { theme: after.theme });
      toast.success(tCommon('saved'));
      currentUser.setOrganizationTheme(after.theme);
      if (currentUser.getState().user?.theme === null) chooseTheme(after.theme);

      setSaved(after.theme);
      if (order === latestChoice.current) setPending(null);
    } catch (cause) {
      setPending(null);

      const refusal = describeRefusal(tErrors, cause, {
        logEvent: LOG_EVENT,
        logger,
      });

      if (refusal !== null) setError(refusal.text);
    }
  };

  return (
    <>
      <PageHeader area={titles.panel} title={titles.section('appearance')} />
      <section
        aria-labelledby={headingId}
        className="flex max-w-160 flex-col gap-3"
      >
        <h2 id={headingId} className="text-heading font-semibold">
          {t('heading')}
        </h2>
        {data === undefined ? (
          <DataTable
            caption={t('heading')}
            columns={[]}
            state={resourceTableState(settings, t('loadFailed'))}
          />
        ) : (
          <ThemePicker
            labelledBy={headingId}
            checked={pending ?? saved ?? data.theme}
            onChoose={(choice: ThemeChoice) => {
              if (isThemeId(choice)) void choose(choice);
            }}
            hint={t('hint')}
            error={error}
          />
        )}
      </section>
    </>
  );
}
