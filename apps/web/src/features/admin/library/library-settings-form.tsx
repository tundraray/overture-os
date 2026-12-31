'use client';

import { useTranslations } from 'next-intl';

import { systemLibraryApi } from '@overture-os/client';
import {
  AdminForm,
  AdminTextField,
  librarySettingsRules,
  parseDecimal,
} from '@overture-os/ui';

import { SettingsSection } from '@/features/admin/settings-section';
import { useResource } from '@/hooks/use-resource';

/** Called after `librarySettingsRules` passed, so the text reads as a number. */
async function save({
  defaultMaxTurns,
}: {
  defaultMaxTurns: string;
}): Promise<void> {
  const turns = parseDecimal(defaultMaxTurns);
  if (turns === null) {
    throw new Error('Library settings: the limit was sent unchecked');
  }

  await systemLibraryApi.saveSettings({ defaultMaxTurns: turns });
}

/** The library's settings under the system settings: "Maximum steps" a new agent or deep agent starts with. */
export function LibrarySettingsForm() {
  const t = useTranslations('admin.library.settings');
  const settings = useResource(systemLibraryApi.settings, 'library:settings');

  return (
    <SettingsSection
      anchor="library-settings"
      title={t('title')}
      loadFailed={t('loadFailed')}
      settings={settings}
    >
      {(data) => (
        <AdminForm
          variant="page"
          initialValues={{ defaultMaxTurns: String(data.defaultMaxTurns) }}
          validate={librarySettingsRules}
          onSubmit={save}
          submitLabel={t('save')}
          savedText={t('saved')}
          onSaved={settings.reload}
          logEvent="admin: library settings"
        >
          {(form) => (
            <AdminTextField
              {...form.field('defaultMaxTurns')}
              label={t('defaultMaxTurns')}
              hint={t('hint')}
              inputMode="numeric"
              inputClassName="w-24"
              value={form.values.defaultMaxTurns}
              onChange={(value) => form.set('defaultMaxTurns', value)}
            />
          )}
        </AdminForm>
      )}
    </SettingsSection>
  );
}
