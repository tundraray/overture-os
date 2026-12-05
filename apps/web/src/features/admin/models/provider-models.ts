import { AccessErrorCode, type PriceRates } from '@overture-os/contracts';
import { isApiRequestError } from '@/lib/api/api-request';
import {
  modelRules,
  type FieldRuleKey,
  type ModelValues,
} from '@/lib/form-rules';

/**
 * The provider's model list, pure parts (model-catalogue design-web KD-3): which fields of a review row the
 * administrator must fill, and where the server's refusal of "Add" is shown.
 */

type PriceField = keyof PriceRates;

const PRICE_FIELDS: readonly PriceField[] = [
  'inputUsdPerMTok',
  'outputUsdPerMTok',
  'cacheWriteUsdPerMTok',
  'cacheReadUsdPerMTok',
];

/**
 * The fields a review row draws, by their path in a `CreateCatalogModelBody`; the value is the row's error key,
 * the key `modelRules` and the model fields use.
 */
const FIELD_OF_PATH: Readonly<Record<string, string>> = {
  name: 'name',
  description: 'description',
  dimensions: 'dimensions',
  inputUsdPerMTok: 'inputUsdPerMTok',
  contextWindowTokens: 'contextWindowTokens',
  maxOutputTokens: 'maxOutputTokens',
  'longContext.aboveInputTokens': 'aboveInputTokens',
  ...Object.fromEntries(
    PRICE_FIELDS.flatMap((field) => [
      [`prices.${field}`, field],
      [`longContext.prices.${field}`, `long.${field}`],
    ]),
  ),
};

/** Where a refused "Add" is shown: a field of a row (by its place in the body), the row of a taken model, or the form. */
export type AddRefusal =
  | { target: 'field'; row: number; field: string; text: string }
  | { target: 'taken'; model: string }
  | { target: 'form' };

/** The first issue of a 400 `VALIDATION_FAILED`: `models.<row>.<path>: <message>`, issues joined by «; ». */
const ISSUE = /(?:^|; )models\.(\d+)\.([\w.]+): ([^;]*)/;

/**
 * KD-3, AC-16.4: `VALIDATION_FAILED` names the row by its number in the body and a field it draws;
 * `MODEL_ID_TAKEN` names the model; `MODEL_PROVIDER_INVALID`, a field the row does not draw and any other failure
 * are the form's error.
 */
export function addRefusalOf(error: unknown): AddRefusal {
  if (!isApiRequestError(error)) return { target: 'form' };
  if (error.code === 'VALIDATION_FAILED') {
    const issue = ISSUE.exec(error.message);
    const field = issue === null ? undefined : FIELD_OF_PATH[issue[2]];
    if (issue === null || field === undefined) return { target: 'form' };
    return {
      target: 'field',
      row: Number(issue[1]),
      field,
      text: issue[3].trim(),
    };
  }
  if (
    error.code === AccessErrorCode.MODEL_ID_TAKEN &&
    typeof error.model === 'string'
  )
    return { target: 'taken', model: error.model };
  return { target: 'form' };
}

const isBlank = (text: string): boolean => text.trim() === '';

type RequiredField = PriceField | 'dimensions';

/** The fields MK-03 calls required: the four prices of a chat model, the input price and dimensions of embeddings. */
function requiredFields(values: ModelValues): RequiredField[] {
  return values.purpose === 'chat'
    ? [...PRICE_FIELDS]
    : ['inputUsdPerMTok', 'dimensions'];
}

const valueOf = (values: ModelValues, field: RequiredField): string =>
  field === 'dimensions' ? values.dimensions : values.prices[field];

/** MK-03, "needs input": a required field of the row is empty. */
export const needsInput = (values: ModelValues): boolean =>
  requiredFields(values).some((field) => isBlank(valueOf(values, field)));

/**
 * The check of "Add" (MK-03): the model dialog's rules, and an empty required field reads "Enter a price" or
 * "Enter the dimensions" (MC-3).
 */
export function reviewErrors(
  values: ModelValues,
): Partial<Record<string, FieldRuleKey>> {
  const errors: Partial<Record<string, FieldRuleKey>> = {
    ...modelRules(values),
  };
  for (const field of requiredFields(values)) {
    if (isBlank(valueOf(values, field)))
      errors[field] =
        field === 'dimensions' ? 'dimensionsRequired' : 'priceRequired';
  }
  return errors;
}
