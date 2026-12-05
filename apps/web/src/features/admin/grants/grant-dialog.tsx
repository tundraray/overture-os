'use client';

import { useLocale, useTranslations } from 'next-intl';
import type {
  CreateGrantBody,
  Grant,
  GrantEffect,
} from '@overture-os/contracts';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { ModelList, type ModelListState } from '@/components/model-list';
import type { ModelListRow } from '@/components/model-list-view';
import { useResource } from '@/hooks/use-resource';
import { adminApi } from '@/features/admin/admin-api';
import { grantRules, quotaUsdOf, type GrantValues } from '@/lib/form-rules';
import {
  catalogueReadiness,
  modelListRow,
  modelOptions,
} from '@/features/admin/model-providers';
import { AdminForm, AdminTextField, CAPTION } from '@/components/admin-form';

export type GrantHolderRef =
  { kind: 'role'; id: string } | { kind: 'user'; id: string };

/** DC-12: the models the holder already has with this effect; the dialog offers them as "already given" (MC-20). */
function heldModels(
  grants: readonly Grant[],
  effect: GrantEffect,
): ReadonlySet<string> {
  return new Set(
    grants
      .filter((grant) => grant.effect === effect)
      .map((grant) => grant.target.model),
  );
}

/** The body exactly as `CreateGrantBody` takes it: one holder, and `quotaUsd` only on an allow with a quota. */
function grantBody(
  holder: GrantHolderRef,
  effect: GrantEffect,
  values: GrantValues,
): CreateGrantBody {
  const holderId =
    holder.kind === 'role' ? { roleId: holder.id } : { userId: holder.id };
  const quotaUsd = values.quota === null ? null : quotaUsdOf(values.quota);
  return {
    ...holderId,
    effect,
    target: { kind: 'model', model: values.model },
    ...(quotaUsd === null ? {} : { quotaUsd }),
  };
}

type GrantDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  holder: GrantHolderRef;
  /** `deny` only for an employee (MC-25 "Deny a model"). */
  effect: GrantEffect;
  /** The holder's grants: models already held with `effect` are offered as "already given". */
  grants: readonly Grant[];
  /** After the grant is created: the owner reads the grants again and closes the dialog. */
  onSaved: () => void;
};

/** UXRD GR-01: one dialog for a role's grant, a personal grant and a personal deny. */
export function GrantDialog({
  open,
  onOpenChange,
  effect,
  ...form
}: GrantDialogProps) {
  const t = useTranslations('admin.grants');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {effect === 'allow' ? t('addAllow') : t('addDeny')}
          </DialogTitle>
        </DialogHeader>
        <GrantForm effect={effect} {...form} />
      </DialogContent>
    </Dialog>
  );
}

/** Mounted with the dialog's content, so the catalogue is read on every opening (read-on-open). */
function GrantForm({
  holder,
  effect,
  grants,
  onSaved,
}: Omit<GrantDialogProps, 'open' | 'onOpenChange'>) {
  const t = useTranslations('admin.grants');
  const tModels = useTranslations('admin.models');
  const locale = useLocale();
  const models = useResource(adminApi.models.list, 'models');
  const providers = useResource(
    adminApi.modelProviders.list,
    'model-providers',
  );
  const held = heldModels(grants, effect);
  // MK-07: chat models that work, a model without tools too (AC-06.3); one already held cannot be chosen (MC-20).
  const modelRows = modelOptions({
    models: models.data ?? [],
    purpose: 'chat',
    place: 'grant',
    readinessOf: catalogueReadiness(models.data ?? [], providers.data ?? []),
    selected: null,
    locale,
  }).map((option) => ({
    ...modelListRow(tModels, option),
    unavailable: held.has(option.value) ? t('dialog.held') : null,
  }));
  const failed = [models, providers].filter(
    (resource) => resource.status === 'error',
  );
  const listState: ModelListState =
    failed.length > 0
      ? 'error'
      : models.data === undefined || providers.data === undefined
        ? 'loading'
        : 'ready';
  const initialValues: GrantValues = {
    model: '',
    quota: effect === 'allow' ? '' : null,
  };

  return (
    <AdminForm
      variant="dialog"
      initialValues={initialValues}
      validate={grantRules}
      onSubmit={async (values) => {
        await adminApi.grants.create(grantBody(holder, effect, values));
      }}
      submitLabel={effect === 'allow' ? t('dialog.allow') : t('dialog.deny')}
      onSaved={onSaved}
      errorContext={{ grantEffect: effect }}
      logEvent="admin: grant create"
    >
      {(form) => (
        <>
          <ModelField
            {...form.field('model')}
            label={t('dialog.model')}
            value={form.values.model}
            onChange={(model) => form.set('model', model)}
            rows={modelRows}
            state={listState}
            onRetry={() => failed.forEach((resource) => resource.reload())}
            disabled={form.saving}
          />
          {form.values.quota !== null && (
            <AdminTextField
              {...form.field('quota')}
              label={t('quota.label')}
              hint={t('quota.hint')}
              inputMode="decimal"
              value={form.values.quota}
              onChange={(quota) => form.set('quota', quota)}
            />
          )}
        </>
      )}
    </AdminForm>
  );
}

type ModelFieldProps = {
  id: string;
  label: string;
  error: string | undefined;
  /** `''` — nothing chosen yet. */
  value: string;
  onChange: (value: string) => void;
  rows: readonly ModelListRow[];
  state: ModelListState;
  onRetry: () => void;
  disabled: boolean;
};

/** «Model» of the grant (enterprise-access GR-01, model-catalogue MK-07): label, `ModelList` in a form field, field error. */
function ModelField({
  id,
  label,
  error,
  value,
  onChange,
  rows,
  state,
  onRetry,
  disabled,
}: ModelFieldProps) {
  const errorId = `${id}-error`;
  return (
    <Field data-invalid={error !== undefined} className="gap-1.5">
      <FieldLabel htmlFor={id} className="text-sm font-medium text-foreground">
        {label}
      </FieldLabel>
      <ModelList
        variant="field"
        id={id}
        rows={rows}
        selected={value === '' ? null : value}
        pinned={null}
        onSelect={(next) => onChange(next ?? '')}
        state={state}
        onRetry={onRetry}
        disabled={disabled}
        invalid={error !== undefined}
        describedBy={error !== undefined ? errorId : undefined}
      />
      <FieldError id={errorId} className={CAPTION}>
        {error}
      </FieldError>
    </Field>
  );
}
