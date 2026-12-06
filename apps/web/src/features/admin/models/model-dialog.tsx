'use client';

import { useRef } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  AccessErrorCode,
  type CatalogModel,
  type ModelDefaults,
  type ModelProviderView,
  type ModelPurpose,
  type PriceRates,
  type UpdateCatalogModelBody,
} from '@overture-os/contracts';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { adminApi } from '@/features/admin/admin-api';
import { fieldErrorText, modelRules, type ModelValues } from '@/lib/form-rules';
import { providerKindText } from '@/features/admin/models/provider-kind';
import { isApiRequestError } from '@/lib/api/api-request';
import type { Formatter } from '@/i18n/formats';
import type { ModelsTranslator } from '@/i18n/catalog';
import { cn } from '@/lib/utils';
import {
  AdminForm,
  AdminRadioField,
  AdminSelectField,
  AdminTextField,
  CAPTION,
  type AdminFormApi,
} from '@/components/admin-form';
import {
  ChatModelFields,
  ChatPrices,
  EmbeddingPrice,
  NEW_CHAT_FIELDS,
  NO_PRICES,
  chatFieldsOf,
  createBodyOf,
  embeddingPriceOf,
  priceText,
  setPurpose,
  tokensText,
} from './model-fields';
import { MODEL_DEFAULT_FIELD_ID } from './model-defaults-form';

const textsOf = (format: Formatter, prices: PriceRates) => ({
  inputUsdPerMTok: priceText(format, prices.inputUsdPerMTok),
  outputUsdPerMTok: priceText(format, prices.outputUsdPerMTok),
  cacheWriteUsdPerMTok: priceText(format, prices.cacheWriteUsdPerMTok),
  cacheReadUsdPerMTok: priceText(format, prices.cacheReadUsdPerMTok),
});

/** A new model: chat, and the only provider chosen at once (MP-06). */
function newModel(providers: readonly ModelProviderView[]): ModelValues {
  return {
    provider: providers.length === 1 ? providers[0].name : null,
    purpose: 'chat',
    modelName: '',
    name: '',
    prices: NO_PRICES,
    longContext: null,
    dimensions: '',
    ...NEW_CHAT_FIELDS,
  };
}

/** A stored model: provider, purpose, the name at the provider and the dimensions are fixed, shown as text. */
function valuesOf(format: Formatter, model: CatalogModel): ModelValues {
  const fixed = {
    provider: model.provider,
    modelName: model.id.slice(model.provider.length + 1),
    name: model.name,
  };
  if (model.purpose === 'embedding') {
    return {
      ...fixed,
      purpose: 'embedding',
      prices: {
        ...NO_PRICES,
        inputUsdPerMTok: priceText(format, model.inputUsdPerMTok),
      },
      longContext: null,
      dimensions: String(model.dimensions),
      ...NEW_CHAT_FIELDS,
    };
  }
  return {
    ...fixed,
    purpose: 'chat',
    prices: textsOf(format, model.prices),
    longContext:
      model.longContext === null
        ? null
        : {
            aboveInputTokens: String(model.longContext.aboveInputTokens),
            prices: textsOf(format, model.longContext.prices),
          },
    dimensions: '',
    description: model.description ?? '',
    toolCalling: model.toolCalling,
    vision: model.vision,
    pdfInput: model.pdfInput,
    reasoningLevels: model.reasoningLevels,
    contextWindowTokens: tokensText(model.contextWindowTokens),
    maxOutputTokens: tokensText(model.maxOutputTokens),
  };
}

/**
 * An edit sends the name and the fields of the model's own purpose that changed; `null` erases a description, a
 * window or an output limit (MK-04). Prices and levels are built in the contract's key order, so their JSON compares them.
 */
function updateBodyOf(
  model: CatalogModel,
  values: ModelValues,
): UpdateCatalogModelBody {
  const name = values.name.trim();
  if (model.purpose === 'embedding')
    return { name, inputUsdPerMTok: embeddingPriceOf(values) };
  const next = chatFieldsOf(values);
  const same = (a: unknown, b: unknown): boolean =>
    JSON.stringify(a) === JSON.stringify(b);
  return {
    name,
    ...(same(next.prices, model.prices) ? {} : { prices: next.prices }),
    ...(same(next.longContext, model.longContext)
      ? {}
      : { longContext: next.longContext }),
    ...(same(next.reasoningLevels, model.reasoningLevels)
      ? {}
      : { reasoningLevels: next.reasoningLevels }),
    ...(next.vision === model.vision ? {} : { vision: next.vision }),
    ...(next.contextWindowTokens === model.contextWindowTokens
      ? {}
      : { contextWindowTokens: next.contextWindowTokens }),
    ...(next.maxOutputTokens === model.maxOutputTokens
      ? {}
      : { maxOutputTokens: next.maxOutputTokens }),
    ...(next.toolCalling === model.toolCalling
      ? {}
      : { toolCalling: next.toolCalling }),
    ...(next.pdfInput === model.pdfInput ? {} : { pdfInput: next.pdfInput }),
    ...(next.description === model.description
      ? {}
      : { description: next.description }),
  };
}

/** MP-06, adding: provider, purpose, the name at the provider with the id it makes. */
function NewModelHead({
  form,
  providers,
}: {
  form: AdminFormApi<ModelValues>;
  providers: readonly ModelProviderView[];
}) {
  const t = useTranslations('admin.models');
  const tErrors = useTranslations('errors');
  const locale = useLocale();
  const { values } = form;
  const chosen = providers.find(
    (provider) => provider.name === values.provider,
  );
  // AC-13.2: a provider whose kind serves no embedding model is not offered one.
  const embeddings = chosen?.servesEmbeddings ?? true;

  const choosePurpose = (purpose: ModelPurpose): void => {
    if (purpose !== values.purpose) setPurpose(form, purpose);
  };

  const chooseProvider = (name: string): void => {
    form.set('provider', name);
    if (
      providers.find((provider) => provider.name === name)?.servesEmbeddings ===
      false
    )
      choosePurpose('chat');
  };

  const providerOptions = [...providers]
    .sort((a, b) => a.name.localeCompare(b.name, locale))
    .map((provider) => ({
      value: provider.name,
      label: t('dialog.providerOption', {
        name: provider.name,
        kind: providerKindText(t, provider.kind).label,
      }),
    }));
  const purposes: readonly ModelPurpose[] = embeddings
    ? ['chat', 'embedding']
    : ['chat'];
  const purposeOptions = purposes.map((purpose) => ({
    value: purpose,
    label: t(`dialog.${purpose}`),
  }));
  const modelName = values.modelName.trim();

  return (
    <>
      <AdminSelectField
        {...form.field('provider')}
        label={t('dialog.provider')}
        value={values.provider}
        // The MC-7 error text doubles as the prompt of the empty field.
        emptyText={fieldErrorText(tErrors, 'modelProviderRequired')}
        options={providerOptions}
        onChange={chooseProvider}
        disabled={form.saving}
      />
      <div className="flex flex-col gap-1.5">
        <AdminRadioField
          label={t('dialog.purpose')}
          value={values.purpose}
          options={purposeOptions}
          onChange={choosePurpose}
        />
        {!embeddings && (
          <p className={cn(CAPTION, 'text-muted-foreground')}>
            {t('dialog.noAnthropicEmbeddings')}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <AdminTextField
          {...form.field('modelName')}
          label={t('dialog.modelName')}
          value={values.modelName}
          mono
          hint={t('dialog.modelNameHint')}
          onChange={(value) => form.set('modelName', value)}
        />
        <p
          className={cn(
            CAPTION,
            'font-mono wrap-break-word text-muted-foreground',
          )}
        >
          {t('dialog.idPreview', {
            provider: values.provider ?? t('dialog.providerPlaceholder'),
            modelName:
              modelName === '' ? t('dialog.modelNamePlaceholder') : modelName,
          })}
        </p>
      </div>
    </>
  );
}

type ModelFieldsProps = {
  form: AdminFormApi<ModelValues>;
  /** `null` while adding. */
  model: CatalogModel | null;
  providers: readonly ModelProviderView[];
};

function ModelFields({ form, model, providers }: ModelFieldsProps) {
  const t = useTranslations('admin.models.dialog');
  const { values } = form;
  return (
    <>
      {model === null ? (
        <NewModelHead form={form} providers={providers} />
      ) : (
        <p className="text-sm wrap-break-word text-foreground">
          {t('fixed', { id: model.id, purpose: t(model.purpose) })}
          {model.purpose === 'embedding' &&
            t('fixedDimensions', { dimensions: model.dimensions })}
        </p>
      )}
      <AdminTextField
        {...form.field('name')}
        label={t('name')}
        value={values.name}
        onChange={(value) => form.set('name', value)}
      />
      {values.purpose === 'chat' && <ChatModelFields form={form} />}
      {values.purpose === 'chat' ? (
        <ChatPrices form={form} />
      ) : (
        <EmbeddingPrice form={form} />
      )}
      {model === null && values.purpose === 'embedding' && (
        <AdminTextField
          {...form.field('dimensions')}
          label={t('dimensions')}
          value={values.dimensions}
          inputMode="numeric"
          hint={t('dimensionsHint')}
          inputClassName="w-24"
          onChange={(value) => form.set('dimensions', value)}
        />
      )}
    </>
  );
}

type ModelDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** `null` adds a model; a model is changed in place, its id, purpose and dimensions never change. */
  model: CatalogModel | null;
  /** All providers of the section; `[]` while their read is loading or failed. */
  providers: readonly ModelProviderView[];
  /** The saved defaults: a new model of a purpose without one offers "Make default"; unknown — not offered. */
  defaults: ModelDefaults | undefined;
  /** Re-reads the "Models" section: after a save, and when the model being changed is already gone (KD-1). */
  reloadAll: () => void;
};

const DEFAULT_OF: Readonly<Record<ModelPurpose, keyof ModelDefaults>> = {
  chat: 'chatModel',
  embedding: 'embeddingModel',
};

/**
 * The notice after models were added (MP-06, MK-03): "Make default" when a purpose of them has no default model yet,
 * the chat first; the MP-01 form holds the value, so the action only takes the admin to its field.
 */
export function notifyAdded(
  t: ModelsTranslator,
  text: string,
  purposes: readonly ModelPurpose[],
  defaults: ModelDefaults | undefined,
): void {
  const unset = (['chat', 'embedding'] as const).find(
    (purpose) =>
      purposes.includes(purpose) &&
      defaults !== undefined &&
      defaults[DEFAULT_OF[purpose]] === null,
  );
  toast.success(
    text,
    unset === undefined
      ? undefined
      : {
          action: {
            label: t('dialog.chooseDefault'),
            onClick: () =>
              document.getElementById(MODEL_DEFAULT_FIELD_ID[unset])?.focus(),
          },
        },
  );
}

/**
 * UXRD MP-06: "Add model" and "Edit" — one dialog form. A taken id is the error of the field
 * "Model name at the provider"; a provider gone meanwhile or one that serves no embeddings is the form's error
 * (`describeAdminError`); a model removed meanwhile (`MODEL_NOT_FOUND`) re-reads the section.
 */
export function ModelDialog({
  open,
  onOpenChange,
  model,
  providers,
  defaults,
  reloadAll,
}: ModelDialogProps) {
  const t = useTranslations('admin.models');
  const format = useFormatter();
  const adding = model === null;
  const addedPurpose = useRef<ModelPurpose>('chat');

  const submit = async (values: ModelValues): Promise<void> => {
    if (model === null) {
      addedPurpose.current = values.purpose;
      await adminApi.models.create({ models: [createBodyOf(values)] });
      return;
    }
    try {
      await adminApi.models.update(model.id, updateBodyOf(model, values));
    } catch (error) {
      if (
        isApiRequestError(error) &&
        error.code === AccessErrorCode.MODEL_NOT_FOUND
      )
        reloadAll();
      throw error;
    }
  };

  const saved = (): void => {
    onOpenChange(false);
    reloadAll();
    if (adding)
      notifyAdded(t, t('dialog.added'), [addedPurpose.current], defaults);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Up to eleven fields with long-request prices: the dialog scrolls rather than leaving the viewport. */}
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{adding ? t('addModel') : t('dialog.edit')}</DialogTitle>
        </DialogHeader>
        <AdminForm
          key={model?.id ?? 'new'}
          variant="dialog"
          initialValues={
            model === null ? newModel(providers) : valuesOf(format, model)
          }
          validate={modelRules}
          onSubmit={submit}
          submitLabel={adding ? t('addModel') : t('dialog.save')}
          // A new model's notice is `saved`'s own: it may carry "Make default".
          savedText={adding ? null : t('dialog.saved')}
          onSaved={saved}
          // The refusal names the provider of the request that was refused.
          errorContext={(values) => ({
            providerName: values.provider ?? undefined,
          })}
          logEvent={adding ? 'admin: model create' : 'admin: model save'}
        >
          {(form) => (
            <ModelFields form={form} model={model} providers={providers} />
          )}
        </AdminForm>
      </DialogContent>
    </Dialog>
  );
}
