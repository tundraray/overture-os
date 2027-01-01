'use client';

import { useTranslations } from 'next-intl';

import type { ToolResultSettings } from '@overture-os/contracts';
import {
  AdminForm,
  AdminTextField,
  toolResultSettingsBodyOf,
  toolResultSettingsRules,
  type ToolResultSettingsValues,
} from '@overture-os/ui';

import { adminApi } from '@/features/admin/admin-api';
import { SettingsSection } from '@/features/admin/settings-section';
import { useResource } from '@/hooks/use-resource';

/** Each field's label is `admin.servers.toolResults.<key>`, its hint `<key>Hint`. */
const FIELDS = ['storeFromChars', 'previewChars', 'readMaxTokens'] as const;

const valuesOf = (settings: ToolResultSettings): ToolResultSettingsValues => ({
  storeFromChars: String(settings.storeFromChars),
  previewChars: String(settings.previewChars),
  readMaxTokens: String(settings.readMaxTokens),
});

/** Called after `toolResultSettingsRules` passed, so every text reads as a number. */
async function save(values: ToolResultSettingsValues): Promise<void> {
  await adminApi.toolResults.save(toolResultSettingsBodyOf(values));
}

/**
 * Under the "MCP servers" list: when an MCP answer reaches the agent as a reference, its preview and one
 * reading page, one "Save" for the three. The next MCP call reads the saved row.
 */
export function ToolResultSettingsForm() {
  const t = useTranslations('admin.servers.toolResults');

  const settings = useResource(
    adminApi.toolResults.get,
    'tool-results:settings',
  );

  return (
    <SettingsSection
      anchor="tool-results"
      title={t('title')}
      loadFailed={t('loadFailed')}
      settings={settings}
    >
      {(data) => (
        <AdminForm<ToolResultSettingsValues>
          variant="page"
          initialValues={valuesOf(data)}
          validate={toolResultSettingsRules}
          hasChange={(values) => {
            const saved = valuesOf(data);
            return FIELDS.some((key) => values[key] !== saved[key]);
          }}
          onSubmit={save}
          submitLabel={t('save')}
          savedText={t('saved')}
          onSaved={settings.reload}
          logEvent="admin: tool result settings"
        >
          {(form) => (
            <>
              {FIELDS.map((key) => (
                <AdminTextField
                  key={key}
                  {...form.field(key)}
                  label={t(key)}
                  hint={t(`${key}Hint`)}
                  inputMode="numeric"
                  inputClassName="w-28"
                  value={form.values[key]}
                  onChange={(value) => form.set(key, value)}
                />
              ))}
            </>
          )}
        </AdminForm>
      )}
    </SettingsSection>
  );
}
