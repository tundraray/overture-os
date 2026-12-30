import type { HttpException } from '@nestjs/common';

import type {
  ModelDefaultInvalidReason,
  ModelProviderInvalidReason,
  ModelPurpose,
} from '@overture-os/contracts';

import { apiError, httpErrorWith } from '../common/api-error';

/**
 * An access error that names the refused model id in `model`: 409 MODEL_ID_TAKEN, 422 MODEL_PROVIDER_INVALID
 * (model-catalogue KD-3) and 422 MODEL_DEFAULT_INVALID, each with its `reason` when it has one.
 */
export function modelError(
  code: 'MODEL_ID_TAKEN' | 'MODEL_PROVIDER_INVALID' | 'MODEL_DEFAULT_INVALID',
  model: string,
  reason?: ModelProviderInvalidReason | ModelDefaultInvalidReason,
): HttpException {
  return httpErrorWith(code, {
    ...(reason === undefined ? {} : { reason }),
    model,
  });
}

/** 400 VALIDATION_FAILED: an update of a catalogue model names fields of the other purpose. */
export function foreignFieldsError(
  purpose: ModelPurpose,
  fields: readonly string[],
): HttpException {
  return apiError(
    400,
    'VALIDATION_FAILED',
    fields.map((field) => `${field}: not a field of a ${purpose} model`),
  );
}
