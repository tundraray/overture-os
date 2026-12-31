'use client';

import { useTranslations } from 'next-intl';

import {
  AdminForm,
  AdminTextField,
  parseDecimal,
  runningAgentsSettingsRules,
} from '@overture-os/ui';

import { adminApi } from '@/features/admin/admin-api';
import { SettingsSection } from '@/features/admin/settings-section';
import { useResource } from '@/hooks/use-resource';

/** Called after `runningAgentsSettingsRules` passed, so the text reads as a whole number. */
async function save({ perUser }: { perUser: string }): Promise<void> {
  const limit = parseDecimal(perUser);
  if (limit === null) {
    throw new Error('Running agents settings: the limit was sent unchecked');
  }

  await adminApi.runningAgents.save({ perUser: limit });
}

/** Under the system settings: how many agents of one user work at once; `0` — no limit. */
export function RunningAgentsSettingsForm() {
  const t = useTranslations('admin.library.runningAgents');

  const settings = useResource(
    adminApi.runningAgents.get,
    'running-agents:settings',
  );

  return (
    <SettingsSection
      anchor="running-agents"
      title={t('title')}
      loadFailed={t('loadFailed')}
      settings={settings}
    >
      {(data) => (
        <AdminForm
          variant="page"
          initialValues={{ perUser: String(data.perUser) }}
          validate={runningAgentsSettingsRules}
          onSubmit={save}
          submitLabel={t('save')}
          savedText={t('saved')}
          onSaved={settings.reload}
          logEvent="admin: running agents settings"
        >
          {(form) => (
            <AdminTextField
              {...form.field('perUser')}
              label={t('perUser')}
              hint={t('hint')}
              inputMode="numeric"
              inputClassName="w-24"
              value={form.values.perUser}
              onChange={(value) => form.set('perUser', value)}
            />
          )}
        </AdminForm>
      )}
    </SettingsSection>
  );
}
