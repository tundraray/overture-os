'use client';

import { settingsHeading } from '@/lib/focus';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { FileSettings } from '@overture-os/contracts';
import { Button } from '@/components/ui/button';
import {
  AdminTextField,
  describeRefusal,
  FormError,
} from '@/components/admin-form';
import { DataTable, resourceTableState } from '@/components/data-table';
import { useResource } from '@/hooks/use-resource';
import { adminApi } from '@/features/admin/admin-api';
import { fieldErrorText, fileSettingsRules } from '@/lib/form-rules';
import { logger } from '@/lib/logger';

const LOG_EVENT = 'admin: file settings';

/** The field and "Save" in one row (settings-form, "Save in place"); the read value starts the field. */
function LimitField({
  settings,
  onSaved,
}: {
  settings: FileSettings;
  onSaved: () => void;
}) {
  const t = useTranslations('admin.models.files');
  const tCommon = useTranslations('common');
  const tErrors = useTranslations('errors');
  const id = useId();
  const [text, setText] = useState(String(settings.maxFileMb));
  const [fieldError, setFieldError] = useState(false);
  const [formError, setFormError] = useState<ReactNode>(null);
  const [saving, setSaving] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving) return;
    setFormError(null);
    const limit = fileSettingsRules({ maxFileMb: text });
    if (!limit.ok) {
      setFieldError(true);
      document.getElementById(id)?.focus();
      return;
    }
    setSaving(true);
    try {
      await adminApi.files.saveSettings({ maxFileMb: limit.maxFileMb });
      logger.info(`${LOG_EVENT}: saved`);
      toast.success(t('saved'));
      onSaved();
    } catch (cause) {
      const refusal = describeRefusal(tErrors, cause, { logEvent: LOG_EVENT });
      if (refusal !== null) setFormError(refusal.text);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form noValidate onSubmit={save} className="flex max-w-150 flex-col gap-4">
      <fieldset disabled={saving} className="contents">
        <AdminTextField
          id={id}
          label={t('maxFileMb')}
          hint={t('hint')}
          inputMode="numeric"
          inputClassName="w-24"
          value={text}
          error={fieldError ? fieldErrorText(tErrors, 'maxFileMb') : undefined}
          onChange={(value) => {
            setText(value);
            setFieldError(false);
          }}
          action={
            <Button type="submit">
              {saving && <LoaderCircle className="animate-spin" aria-hidden />}
              {saving ? tCommon('saving') : t('save')}
            </Button>
          }
        />
      </fieldset>
      {formError !== null && <FormError>{formError}</FormError>}
    </form>
  );
}

/**
 * conversation-files CF-10, the last block of "Models": the largest conversation file. It reads its own value, so it
 * loads and fails on its own; the next upload and the next `save_file` read the saved limit.
 */
export function FileSettingsForm() {
  const t = useTranslations('admin.models.files');
  const headingId = useId();
  const settings = useResource(adminApi.files.settings, 'files:settings');
  const data = settings.data;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2
        id={headingId}
        {...settingsHeading('file-settings')}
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
        // Every save moves `updatedAt`: the new read starts the field from the value the server now holds.
        <LimitField
          key={data.updatedAt ?? 'default'}
          settings={data}
          onSaved={settings.reload}
        />
      )}
    </section>
  );
}
