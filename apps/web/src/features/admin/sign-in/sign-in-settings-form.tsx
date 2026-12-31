'use client';

import { useFormatter, useTranslations } from 'next-intl';

import type { SignInSettings } from '@overture-os/contracts';
import {
  AdminForm,
  AdminTextField,
  CAPTION,
  cn,
  hoursToMinutes,
  minutesToHours,
  signInSettingsRules,
  type Formatter,
  type SignInSettingsValues,
} from '@overture-os/ui';

import { adminApi } from '@/features/admin/admin-api';
import { SettingsSection } from '@/features/admin/settings-section';
import { useResource } from '@/hooks/use-resource';

/**
 * The form shows hours; until an address is saved, the address the administrator opened the web at,
 * which is also where the browser reaches the API. Runs only on `useResource` data, so in the browser.
 */
const valuesOf = (
  format: Formatter,
  settings: SignInSettings,
): SignInSettingsValues => ({
  publicUrl: settings.publicUrl ?? window.location.origin,
  idleHours: minutesToHours(format, settings.idleMinutes),
  absoluteHours: minutesToHours(format, settings.absoluteMinutes),
});

/**
 * One form, one "Save" — the address and both limits go in one `PUT`, in minutes.
 * Called after `signInSettingsRules` passed, so both hours read as numbers.
 */
async function save({
  publicUrl,
  idleHours,
  absoluteHours,
}: SignInSettingsValues): Promise<void> {
  await adminApi.signInSettings.save({
    publicUrl: publicUrl.trim(),
    idleMinutes: minutesOf(idleHours),
    absoluteMinutes: minutesOf(absoluteHours),
  });
}

function minutesOf(hours: string): number {
  const minutes = hoursToMinutes(hours);
  if (minutes === null) {
    throw new Error('Sign-in settings: hours were sent unchecked');
  }

  return minutes;
}

/** The address of the web and the limits of a session. */
export function SignInSettingsForm() {
  const t = useTranslations('admin.signIn.settings');
  const format = useFormatter();
  const settings = useResource(adminApi.signInSettings.get, 'sign-in-settings');

  return (
    <SettingsSection
      anchor="sign-in-settings"
      title={t('title')}
      loadFailed={t('loadFailed')}
      settings={settings}
    >
      {(data) => (
        <>
          <AdminForm
            variant="page"
            initialValues={valuesOf(format, data)}
            validate={signInSettingsRules}
            onSubmit={save}
            submitLabel={t('save')}
            savedText={t('saved')}
            onSaved={settings.reload}
            logEvent="admin: sign-in settings"
          >
            {(form) => (
              <>
                <AdminTextField
                  {...form.field('publicUrl')}
                  label={t('publicUrl')}
                  mono
                  type="url"
                  inputMode="url"
                  value={form.values.publicUrl}
                  onChange={(value) => form.set('publicUrl', value)}
                />
                <AdminTextField
                  {...form.field('idleHours')}
                  label={t('idle')}
                  hint={t('idleHint')}
                  inputMode="decimal"
                  suffix={t('hours')}
                  inputClassName="w-24"
                  value={form.values.idleHours}
                  onChange={(value) => form.set('idleHours', value)}
                />
                <AdminTextField
                  {...form.field('absoluteHours')}
                  label={t('absolute')}
                  hint={t('absoluteHint')}
                  inputMode="decimal"
                  suffix={t('hours')}
                  inputClassName="w-24"
                  value={form.values.absoluteHours}
                  onChange={(value) => form.set('absoluteHours', value)}
                />
              </>
            )}
          </AdminForm>
          <p className={cn(CAPTION, 'max-w-160 text-muted-foreground')}>
            {t('note')}
          </p>
        </>
      )}
    </SettingsSection>
  );
}
