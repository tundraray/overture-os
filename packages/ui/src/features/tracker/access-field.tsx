'use client';

import type { RefObject } from 'react';
import { useTranslations } from 'use-intl';

import {
  TrackerAccessSchema,
  type TrackerAccess,
} from '@overture-os/contracts';

import { AdminRadioField } from '../../admin-form';
import { Checkbox } from '../../checkbox';

export type AccessFieldProps = {
  value: TrackerAccess;
  /** The consent to "Full access"; every new choice of the access clears it. */
  consent: boolean;
  onChange: (access: TrackerAccess, consent: boolean) => void;
  /** Takes focus when the form is saved without the consent. */
  consentRef: RefObject<HTMLButtonElement | null>;
  /** The saved record has full access already: no consent is asked. */
  granted: boolean;
  disabled: boolean;
};

/** What a run may do without the user: "Read only", or "Full access" with the consent under it. */
export function AccessField({
  value,
  consent,
  onChange,
  consentRef,
  granted,
  disabled,
}: AccessFieldProps) {
  const t = useTranslations('tracker.access');
  return (
    <div className="flex flex-col gap-4">
      <AdminRadioField
        label={t('label')}
        value={value}
        onChange={(access) => onChange(access, false)}
        options={TrackerAccessSchema.options.map((access) => ({
          value: access,
          label: t(access),
          hint: t(`${access}Hint`),
          disabled,
        }))}
      />
      {value === 'full' && !granted && (
        <label className="flex animate-in items-start gap-2 rounded-md border border-border bg-card p-2 text-ui text-foreground fade-in-0 duration-(--duration-fast)">
          <Checkbox
            ref={consentRef}
            checked={consent}
            onCheckedChange={(checked) => onChange(value, checked)}
            disabled={disabled}
            className="mt-0.5 touch:after:-inset-3.5"
          />
          <span>{t('consent')}</span>
        </label>
      )}
    </div>
  );
}
