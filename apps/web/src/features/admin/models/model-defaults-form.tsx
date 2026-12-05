'use client';

import { settingsHeading } from '@/lib/focus';
import { useId } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type {
  CatalogModel,
  ModelDefaults,
  ModelProviderView,
  ModelPurpose,
} from '@overture-os/contracts';
import { ModelList } from '@/components/model-list';
import type { ModelListRow } from '@/components/model-list-view';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import type { Resource } from '@/hooks/use-resource';
import { adminApi } from '@/features/admin/admin-api';
import {
  catalogueReadiness,
  modelListRow,
  modelOptions,
  type ModelOption,
} from '@/features/admin/model-providers';
import { AdminForm, CAPTION, FormWarning } from '@/components/admin-form';
import { cn } from '@/lib/utils';
import { DataTable, type DataTableState } from '@/components/data-table';
import type { ModelsTranslator } from '@/i18n/catalog';

/** Constant ids, so "Make default" of the model dialog can move focus into the field of its purpose. */
export const MODEL_DEFAULT_FIELD_ID = {
  chat: 'model-default-chat',
  embedding: 'model-default-embedding',
} as const satisfies Record<ModelPurpose, string>;

type DefaultsValues = { chat: string | null; embedding: string | null };

function warningOf(
  t: ModelsTranslator,
  purpose: ModelPurpose,
  chosen: ModelOption | undefined,
  value: string | null,
): string | undefined {
  if (value === null) return t(`defaults.${purpose}.notChosen`);
  if (chosen === undefined || chosen.unavailableReason === null)
    return undefined;
  const notWorking = t('defaults.notWorking', {
    model: chosen.name,
    reason: chosen.unavailableReason,
    provider: chosen.provider,
  });
  return `${notWorking} ${t(`defaults.${purpose}.consequence`)}`;
}

/** The three reads together: the fields' options come from the catalogue and the providers (design-web, where it differs from the UXRD). */
function loadState(
  t: ModelsTranslator,
  resources: readonly Resource<unknown>[],
): DataTableState {
  const failed = resources.filter((resource) => resource.status === 'error');
  if (failed.length > 0) {
    return {
      status: 'error',
      message: t('defaults.loadFailed'),
      onRetry: () => failed.forEach((resource) => resource.reload()),
    };
  }
  return { status: 'loading' };
}

type ModelDefaultsFormProps = {
  defaults: Resource<ModelDefaults>;
  providers: Resource<ModelProviderView[]>;
  catalog: Resource<CatalogModel[]>;
  reloadAll: () => void;
};

/** MP-01: the chat and the embedding model by default, the first block of "Models". */
export function ModelDefaultsForm({
  defaults,
  providers,
  catalog,
  reloadAll,
}: ModelDefaultsFormProps) {
  const t = useTranslations('admin.models');
  const locale = useLocale();
  const headingId = useId();
  const saved = defaults.data;
  const providerList = providers.data;
  const models = catalog.data;
  const ready =
    saved !== undefined && providerList !== undefined && models !== undefined;

  // MK-07: a chat model without tools is unavailable; the chosen model that is off or broken stays first.
  const optionsOf = (
    purpose: ModelPurpose,
    selected: string | null,
  ): ModelOption[] =>
    ready
      ? modelOptions({
          models,
          purpose,
          place: 'default',
          readinessOf: catalogueReadiness(models, providerList),
          selected,
          locale,
        })
      : [];

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2
        id={headingId}
        {...settingsHeading('model-defaults')}
        className="text-base leading-6 font-semibold outline-none"
      >
        {t('defaultsTitle')}
      </h2>
      {!ready ? (
        <div className="max-w-160">
          <DataTable
            caption={t('defaultsTitle')}
            columns={[]}
            state={loadState(t, [defaults, providers, catalog])}
          />
        </div>
      ) : (
        // KD-1: remounted only when the saved values change, so a change in another block keeps an unsaved choice.
        <AdminForm<DefaultsValues>
          key={`${saved.chatModel}|${saved.embeddingModel}`}
          variant="page"
          initialValues={{
            chat: saved.chatModel,
            embedding: saved.embeddingModel,
          }}
          validate={() => ({})}
          onSubmit={async (values) => {
            await adminApi.modelDefaults.save({
              chatModel: values.chat,
              embeddingModel: values.embedding,
            });
          }}
          submitLabel={t('defaults.save')}
          savedText={t('defaults.saved')}
          onSaved={reloadAll}
          logEvent="admin: model defaults save"
        >
          {(form) =>
            (['chat', 'embedding'] as const).map((purpose) => {
              const value = form.values[purpose];
              const options = optionsOf(purpose, value);
              const chosen = options.find((option) => option.value === value);
              const nothingToChoose = options.every(
                (option) => option.unavailableReason !== null,
              );
              return (
                <DefaultModelField
                  key={purpose}
                  id={MODEL_DEFAULT_FIELD_ID[purpose]}
                  label={t(`defaults.${purpose}.label`)}
                  value={value}
                  rows={options.map((option) => modelListRow(t, option))}
                  onChange={(next) => form.set(purpose, next)}
                  error={form.field(purpose).error}
                  hint={t(
                    nothingToChoose
                      ? `defaults.${purpose}.nothingToChoose`
                      : `defaults.${purpose}.hint`,
                  )}
                  warning={warningOf(t, purpose, chosen, value)}
                  // The Base UI trigger is not a native field: the form's disabled fieldset does not reach it.
                  disabled={form.saving || nothingToChoose}
                />
              );
            })
          }
        </AdminForm>
      )}
    </section>
  );
}

type DefaultModelFieldProps = {
  id: string;
  label: string;
  /** `null` — not chosen: the pinned row «Not chosen». */
  value: string | null;
  rows: readonly ModelListRow[];
  onChange: (value: string | null) => void;
  error: string | undefined;
  hint: string;
  /** settings-form warning under the field: the consequence of the choice; it does not block saving. */
  warning: string | undefined;
  disabled: boolean;
};

/** MP-01, MK-07: a default model in `ModelList`, «Not chosen» pinned above the models; hint, warning, field error. */
function DefaultModelField({
  id,
  label,
  value,
  rows,
  onChange,
  error,
  hint,
  warning,
  disabled,
}: DefaultModelFieldProps) {
  const t = useTranslations('admin.models');
  const hintId = `${id}-hint`;
  const warningId = `${id}-warning`;
  const errorId = `${id}-error`;
  const describedBy = [
    hintId,
    warning !== undefined ? warningId : null,
    error !== undefined ? errorId : null,
  ]
    .filter((part) => part !== null)
    .join(' ');
  return (
    <Field data-invalid={error !== undefined} className="gap-2">
      <FieldLabel htmlFor={id} className="font-medium text-foreground">
        {label}
      </FieldLabel>
      <ModelList
        variant="field"
        id={id}
        rows={rows}
        selected={value}
        pinned={{ label: t('defaults.none') }}
        onSelect={onChange}
        state="ready"
        disabled={disabled}
        invalid={error !== undefined}
        describedBy={describedBy}
      />
      <FieldDescription
        id={hintId}
        className={cn(CAPTION, '-mt-1 text-muted-foreground')}
      >
        {hint}
      </FieldDescription>
      {warning !== undefined && (
        <div id={warningId}>
          <FormWarning>{warning}</FormWarning>
        </div>
      )}
      <FieldError id={errorId} className={cn(CAPTION, '-mt-1')}>
        {error}
      </FieldError>
    </Field>
  );
}
