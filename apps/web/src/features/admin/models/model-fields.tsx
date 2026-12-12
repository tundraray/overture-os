'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';
import {
  MODEL_DESCRIPTION_MAX_LENGTH,
  ModelReasoningLevelSchema,
  type CreateCatalogModelBody,
  type ModelPurpose,
  type ModelReasoningLevel,
  type PriceRates,
} from '@overture-os/contracts';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import {
  parseDecimal,
  parseGroupedInteger,
  type ModelValues,
} from '@/lib/form-rules';
import type { Formatter } from '@/i18n/formats';
import { cn } from '@/lib/utils';
import {
  AdminTextField,
  CAPTION,
  type AdminFormApi,
} from '@/components/admin-form';

/**
 * The fields of a catalogue model and the body they make (model-catalogue MK-04, KD-3): the model dialog draws them,
 * and so does a row of the provider's model list, which holds its values in the same `ModelValues`.
 */

type PriceField = keyof PriceRates;
type PriceTexts = ModelValues['prices'];

/**
 * UXRD MC-30: the four prices in the order of the catalogue's columns and the dialog's fields; each one's label
 * is `admin.models.dialog.price.{field}`.
 */
export const PRICES: readonly PriceField[] = [
  'inputUsdPerMTok',
  'outputUsdPerMTok',
  'cacheWriteUsdPerMTok',
  'cacheReadUsdPerMTok',
];

/** MP-06: an embedding model is priced by its input only. */
const EMBEDDING_PRICES = PRICES.filter((field) => field === 'inputUsdPerMTok');

export const NO_PRICES: PriceTexts = {
  inputUsdPerMTok: '',
  outputUsdPerMTok: '',
  cacheWriteUsdPerMTok: '',
  cacheReadUsdPerMTok: '',
};

/** The chat fields of a new model (MK-04): it calls tools, and nothing else is set. */
export const NEW_CHAT_FIELDS: Pick<
  ModelValues,
  | 'description'
  | 'toolCalling'
  | 'vision'
  | 'pdfInput'
  | 'reasoningLevels'
  | 'contextWindowTokens'
  | 'maxOutputTokens'
> = {
  description: '',
  toolCalling: true,
  vision: false,
  pdfInput: false,
  reasoningLevels: [],
  contextWindowTokens: '',
  maxOutputTokens: '',
};

/** A stored price as the field shows it: every significant digit up to nine decimals, the page's decimal mark. */
export const priceText = (format: Formatter, usd: number): string =>
  format.number(usd, { useGrouping: false, maximumFractionDigits: 9 });

/** Tokens as the field shows them: digits only, like the long-request threshold (CW-01); `''` — not set. */
export const tokensText = (tokens: number | null): string =>
  tokens === null ? '' : String(tokens);

/** A number the field rule already accepted; a `null` here is a defect of the rule, not of the input. */
function numberOf(text: string): number {
  const value = parseDecimal(text);
  if (value === null)
    throw new Error(
      `model form: «${text}» passed the field rule but is not a number`,
    );
  return value;
}

const ratesOf = (prices: PriceTexts): PriceRates => ({
  inputUsdPerMTok: numberOf(prices.inputUsdPerMTok),
  outputUsdPerMTok: numberOf(prices.outputUsdPerMTok),
  cacheWriteUsdPerMTok: numberOf(prices.cacheWriteUsdPerMTok),
  cacheReadUsdPerMTok: numberOf(prices.cacheReadUsdPerMTok),
});

/** CW-01, MK-04: tokens the field rule accepted, digits grouped by three; `null` for an empty field. */
function tokensOf(text: string): number | null {
  if (text.trim() === '') return null;
  const tokens = parseGroupedInteger(text);
  if (tokens === null)
    throw new Error(
      `model form: «${text}» passed the field rule but is not a token count`,
    );
  return tokens;
}

/** A stored embedding model's only price. */
export const embeddingPriceOf = (values: ModelValues): number =>
  numberOf(values.prices.inputUsdPerMTok);

/**
 * A chat model's fields as the catalogue stores them, in the contract's key order: the prices (`longContext: null`
 * while the checkbox is off), the marks and levels, and `null` for an empty description, window or output limit.
 */
export function chatFieldsOf(values: ModelValues) {
  const description = values.description.trim();
  return {
    prices: ratesOf(values.prices),
    longContext:
      values.longContext === null
        ? null
        : {
            aboveInputTokens: numberOf(values.longContext.aboveInputTokens),
            prices: ratesOf(values.longContext.prices),
          },
    reasoningLevels: values.reasoningLevels,
    vision: values.vision,
    contextWindowTokens: tokensOf(values.contextWindowTokens),
    maxOutputTokens: tokensOf(values.maxOutputTokens),
    toolCalling: values.toolCalling,
    pdfInput: values.pdfInput,
    description: description === '' ? null : description,
  };
}

/**
 * DC-2: the whole id `{provider}/{name at the provider}` and only the fields of the purpose — the server refuses a
 * field of the other purpose. A field left empty is not sent: its absence means none.
 */
export function createBodyOf(values: ModelValues): CreateCatalogModelBody {
  if (values.provider === null)
    throw new Error('model form: no provider passed the field rule');
  const id = `${values.provider}/${values.modelName.trim()}`;
  const name = values.name.trim();
  if (values.purpose === 'embedding') {
    return {
      id,
      name,
      purpose: 'embedding',
      inputUsdPerMTok: embeddingPriceOf(values),
      dimensions: numberOf(values.dimensions),
    };
  }
  const { contextWindowTokens, maxOutputTokens, description, ...always } =
    chatFieldsOf(values);
  return {
    id,
    name,
    purpose: 'chat',
    ...always,
    ...(contextWindowTokens === null ? {} : { contextWindowTokens }),
    ...(maxOutputTokens === null ? {} : { maxOutputTokens }),
    ...(description === null ? {} : { description }),
  };
}

type PriceGroupProps = {
  /** The group's name: the unit, and for the second group what its prices are for. */
  legend: string;
  form: AdminFormApi<ModelValues>;
  fields: typeof PRICES;
  prices: PriceTexts;
  /** `''` for the ordinary prices, `long.` for the long-request ones: the error keys of `modelRules`. */
  errorPrefix: '' | 'long.';
  onChange: (prices: PriceTexts) => void;
};

/** Prices of a model, ordinary or for long requests: one group of fields under the unit. */
function PriceGroup({
  legend,
  form,
  fields,
  prices,
  errorPrefix,
  onChange,
}: PriceGroupProps) {
  const t = useTranslations('admin.models.dialog.price');
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className={cn(CAPTION, 'mb-2 text-muted-foreground')}>
        {legend}
      </legend>
      <div className="grid grid-cols-2 gap-4">
        {fields.map((field) => {
          const key = `${errorPrefix}${field}`;
          return (
            <AdminTextField
              key={key}
              {...form.field(key)}
              label={t(field)}
              value={prices[field]}
              inputMode="decimal"
              onChange={(value) => {
                onChange({ ...prices, [field]: value });
                form.clearError(key);
              }}
            />
          );
        })}
      </div>
    </fieldset>
  );
}

const LONG_ERROR_KEYS = [
  'aboveInputTokens',
  ...PRICES.map((field) => `long.${field}`),
];

/** The error keys of the purpose-specific fields, cleared when the purpose changes along with their values. */
const PURPOSE_ERROR_KEYS = [
  ...PRICES,
  'dimensions',
  'contextWindowTokens',
  'maxOutputTokens',
  ...LONG_ERROR_KEYS,
];

/**
 * MP-06: a purpose change takes away the other purpose's fields with what was typed in them; a chat model starts as
 * a new one (MK-04).
 */
export function setPurpose(
  form: AdminFormApi<ModelValues>,
  purpose: ModelPurpose,
): void {
  form.set('purpose', purpose);
  form.set('prices', NO_PRICES);
  form.set('longContext', null);
  form.set('dimensions', '');
  form.set('description', NEW_CHAT_FIELDS.description);
  form.set('toolCalling', NEW_CHAT_FIELDS.toolCalling);
  form.set('vision', NEW_CHAT_FIELDS.vision);
  form.set('pdfInput', NEW_CHAT_FIELDS.pdfInput);
  form.set('reasoningLevels', NEW_CHAT_FIELDS.reasoningLevels);
  form.set('contextWindowTokens', NEW_CHAT_FIELDS.contextWindowTokens);
  form.set('maxOutputTokens', NEW_CHAT_FIELDS.maxOutputTokens);
  PURPOSE_ERROR_KEYS.forEach(form.clearError);
}

/** A chat model's four prices, then its long-request prices. */
export function ChatPrices({ form }: { form: AdminFormApi<ModelValues> }) {
  const t = useTranslations('admin.models.dialog');
  return (
    <>
      <PriceGroup
        legend={t('priceUnit')}
        form={form}
        fields={PRICES}
        prices={form.values.prices}
        errorPrefix=""
        onChange={(prices) => form.set('prices', prices)}
      />
      <LongContextPrices form={form} />
    </>
  );
}

/** "Different prices for long requests": the checkbox, and while it is on the threshold and the second prices. */
export function LongContextPrices({
  form,
}: {
  form: AdminFormApi<ModelValues>;
}) {
  const t = useTranslations('admin.models.dialog');
  const checkboxId = useId();
  const long = form.values.longContext;

  const toggleLong = (on: boolean): void => {
    form.set(
      'longContext',
      on ? { aboveInputTokens: '', prices: NO_PRICES } : null,
    );
    if (!on) LONG_ERROR_KEYS.forEach(form.clearError);
  };

  return (
    <>
      <Field orientation="horizontal" className="gap-2">
        <Checkbox
          id={checkboxId}
          checked={long !== null}
          disabled={form.saving}
          onCheckedChange={(checked) => toggleLong(checked)}
        />
        <FieldLabel
          htmlFor={checkboxId}
          className="text-ui font-normal text-foreground"
        >
          {t('longContext')}
        </FieldLabel>
      </Field>
      {long !== null && (
        <>
          <AdminTextField
            {...form.field('aboveInputTokens')}
            label={t('threshold')}
            value={long.aboveInputTokens}
            inputMode="numeric"
            onChange={(value) => {
              form.set('longContext', { ...long, aboveInputTokens: value });
              form.clearError('aboveInputTokens');
            }}
          />
          <PriceGroup
            legend={t('longPriceUnit')}
            form={form}
            fields={PRICES}
            prices={long.prices}
            errorPrefix="long."
            onChange={(prices) => form.set('longContext', { ...long, prices })}
          />
        </>
      )}
    </>
  );
}

export function EmbeddingPrice({ form }: { form: AdminFormApi<ModelValues> }) {
  const t = useTranslations('admin.models.dialog');
  return (
    <PriceGroup
      legend={t('priceUnit')}
      form={form}
      fields={EMBEDDING_PRICES}
      prices={form.values.prices}
      errorPrefix=""
      onChange={(prices) => form.set('prices', prices)}
    />
  );
}

/** MK-04: a chat model's capabilities, each a checkbox with its hint (MC-4). */
type CapabilityMark = 'toolCalling' | 'vision' | 'pdfInput';

function CapabilityField({
  form,
  mark,
}: {
  form: AdminFormApi<ModelValues>;
  mark: CapabilityMark;
}) {
  const t = useTranslations('admin.models.dialog');
  const checkboxId = useId();
  const hintId = useId();
  return (
    <Field orientation="horizontal" className="items-start gap-2">
      <Checkbox
        id={checkboxId}
        checked={form.values[mark]}
        disabled={form.saving}
        aria-describedby={hintId}
        onCheckedChange={(checked) => form.set(mark, checked)}
      />
      <div className="flex flex-col gap-1">
        <FieldLabel
          htmlFor={checkboxId}
          className="text-ui font-normal text-foreground"
        >
          {t(mark)}
        </FieldLabel>
        <FieldDescription
          id={hintId}
          className={cn(CAPTION, 'text-muted-foreground')}
        >
          {t(`${mark}Hint`)}
        </FieldDescription>
      </div>
    </Field>
  );
}

/** The levels kept in the platform's ascending order, whatever order they were ticked in. */
const ascendingLevels = (
  levels: ReadonlySet<ModelReasoningLevel>,
): ModelReasoningLevel[] =>
  ModelReasoningLevelSchema.options.filter((level) => levels.has(level));

/**
 * MK-04, item 3: the six levels as checkbox pills in two rows, ascending; each the depth word and the platform's name
 * of the level in Mono, so the administrator matches it with the provider's page. None ticked — the model does not
 * reason.
 */
function ReasoningLevelsField({ form }: { form: AdminFormApi<ModelValues> }) {
  const t = useTranslations('admin.models.dialog');
  const tLevel = useTranslations('chat.composer.model.levels');
  const legendId = useId();
  const hintId = useId();
  const chosen = new Set(form.values.reasoningLevels);
  const toggle = (level: ModelReasoningLevel, on: boolean): void => {
    const next = new Set(chosen);
    if (on) next.add(level);
    else next.delete(level);
    form.set('reasoningLevels', ascendingLevels(next));
  };
  return (
    <FieldSet className="gap-2" aria-describedby={hintId}>
      <FieldLegend
        id={legendId}
        variant="label"
        className="mb-0 text-ui font-medium text-foreground"
      >
        {t('reasoningLevels')}
        <span className="font-normal text-muted-foreground">
          {' '}
          {t('optional')}
        </span>
      </FieldLegend>
      <div className="flex flex-wrap gap-2">
        {ModelReasoningLevelSchema.options.map((level) => (
          <label
            key={level}
            className="flex items-center gap-2 rounded-full border border-border px-3 py-1 text-ui text-foreground has-data-checked:border-primary has-data-checked:bg-state-active"
          >
            <Checkbox
              checked={chosen.has(level)}
              disabled={form.saving}
              onCheckedChange={(checked) => toggle(level, checked)}
            />
            <span>{tLevel(level)}</span>
            <span className="font-mono text-caption text-muted-foreground">
              {level}
            </span>
          </label>
        ))}
      </div>
      <FieldDescription
        id={hintId}
        className={cn(CAPTION, 'text-muted-foreground')}
      >
        {t('reasoningLevelsHint')}
      </FieldDescription>
    </FieldSet>
  );
}

/** MK-04: a chat model's fields after its name — description, capabilities, levels, window and output limit. */
export function ChatModelFields({ form }: { form: AdminFormApi<ModelValues> }) {
  const t = useTranslations('admin.models.dialog');
  const { values } = form;
  return (
    <>
      <AdminTextField
        {...form.field('description')}
        label={t('description')}
        optional={t('optional')}
        value={values.description}
        multiline
        maxLength={MODEL_DESCRIPTION_MAX_LENGTH}
        hint={t('descriptionHint')}
        onChange={(value) => form.set('description', value)}
      />
      <CapabilityField form={form} mark="toolCalling" />
      <CapabilityField form={form} mark="vision" />
      <CapabilityField form={form} mark="pdfInput" />
      <ReasoningLevelsField form={form} />
      <AdminTextField
        {...form.field('contextWindowTokens')}
        label={t('contextWindow')}
        optional={t('optional')}
        value={values.contextWindowTokens}
        inputMode="numeric"
        hint={t('contextWindowHint')}
        // Holds «1 000 000» whole and does not stretch across the dialog.
        inputClassName="w-32"
        onChange={(value) => form.set('contextWindowTokens', value)}
      />
      <AdminTextField
        {...form.field('maxOutputTokens')}
        label={t('maxOutputTokens')}
        optional={t('optional')}
        value={values.maxOutputTokens}
        inputMode="numeric"
        hint={t('maxOutputTokensHint')}
        inputClassName="w-32"
        onChange={(value) => form.set('maxOutputTokens', value)}
      />
    </>
  );
}
