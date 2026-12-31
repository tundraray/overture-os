'use client';

import { LoaderCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';

import type { FileSettings } from '@overture-os/contracts';
import {
  AdminTextField,
  Button,
  describeRefusal,
  fieldErrorText,
  fileSettingsRules,
  FormError,
} from '@overture-os/ui';

import { adminApi } from '@/features/admin/admin-api';
import { SettingsSection } from '@/features/admin/settings-section';
import { useResource } from '@/hooks/use-resource';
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
      await adminApi.files.save({ maxFileMb: limit.maxFileMb });
      logger.info(`${LOG_EVENT}: saved`);
      toast.success(t('saved'));
      onSaved();
    } catch (cause) {
      const refusal = describeRefusal(tErrors, cause, {
        logEvent: LOG_EVENT,
        logger,
      });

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
      {(data) => <LimitField settings={data} onSaved={settings.reload} />}
    </SettingsSection>
  );
}
