'use client';

import { settingsHeading } from '@/lib/focus';
import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { useResource } from '@/hooks/use-resource';
import { adminApi } from '@/features/admin/admin-api';
import { parseDecimal, runningAgentsSettingsRules } from '@/lib/form-rules';
import { AdminForm, AdminTextField } from '@/components/admin-form';
import { DataTable, resourceTableState } from '@/components/data-table';

/** Called after `runningAgentsSettingsRules` passed, so the text reads as a whole number. */
async function save({ perEmployee }: { perEmployee: string }): Promise<void> {
  const limit = parseDecimal(perEmployee);
  if (limit === null)
    throw new Error('Running agents settings: the limit was sent unchecked');
  await adminApi.runningAgents.saveSettings({ perEmployee: limit });
}

/** turn-context TC-07 under the system settings: how many agents of one employee work at once; `0` — no limit. */
export function RunningAgentsSettingsForm() {
  const t = useTranslations('admin.library.runningAgents');
  const headingId = useId();
  const settings = useResource(
    adminApi.runningAgents.settings,
    'running-agents:settings',
  );
  const data = settings.data;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2
        id={headingId}
        {...settingsHeading('running-agents')}
        className="text-base leading-6 font-semibold outline-none"
      >
        {t('title')}
      </h2>
      {data === undefined ? (
        <DataTable
          caption={t('title')}
          columns={[]}
          state={resourceTableState(settings, t('loadFailed'))}
        />
      ) : (
        // Every save moves `updatedAt`: the new read starts the form from the value the server now holds.
        <AdminForm
          key={data.updatedAt ?? 'defaults'}
          variant="page"
          initialValues={{ perEmployee: String(data.perEmployee) }}
          validate={runningAgentsSettingsRules}
          onSubmit={save}
          submitLabel={t('save')}
          savedText={t('saved')}
          onSaved={settings.reload}
          logEvent="admin: running agents settings"
        >
          {(form) => (
            <AdminTextField
              {...form.field('perEmployee')}
              label={t('perEmployee')}
              hint={t('hint')}
              inputMode="numeric"
              inputClassName="w-24"
              value={form.values.perEmployee}
              onChange={(value) => form.set('perEmployee', value)}
            />
          )}
        </AdminForm>
      )}
    </section>
  );
}
