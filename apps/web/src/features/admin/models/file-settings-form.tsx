'use client';

import { useTranslations } from 'next-intl';

import {
  AdminForm,
  AdminTextField,
  fileSettingsRules,
  parseDecimal,
} from '@overture-os/ui';

import { adminApi } from '@/features/admin/admin-api';
import { SettingsSection } from '@/features/admin/settings-section';
import { useResource } from '@/hooks/use-resource';

/**
 * The last block of "Models": the largest conversation file. It reads its own value, so it
 * loads and fails on its own; the next upload and the next `save_file` read the saved limit.
 */
export function FileSettingsForm() {
  const t = useTranslations('admin.models.files');
  const settings = useResource(adminApi.files.get, 'files:settings');

  return (
    <SettingsSection
      anchor="file-settings"
      title={t('title')}
      loadFailed={t('loadFailed')}
      settings={settings}
    >
      {(data) => (
        <AdminForm
          variant="page"
          initialValues={{ maxFileMb: String(data.maxFileMb) }}
          validate={fileSettingsRules}
          onSubmit={async ({ maxFileMb }) => {
            await adminApi.files.save({ maxFileMb: parseDecimal(maxFileMb) });
          }}
          submitLabel={t('save')}
          savedText={t('saved')}
          onSaved={settings.reload}
          logEvent="admin: file settings"
        >
          {(form) => (
            <AdminTextField
              {...form.field('maxFileMb')}
              label={t('maxFileMb')}
              hint={t('hint')}
              inputMode="numeric"
              inputClassName="w-24"
              value={form.values.maxFileMb}
              onChange={(value) => form.set('maxFileMb', value)}
            />
          )}
        </AdminForm>
      )}
    </SettingsSection>
  );
}
