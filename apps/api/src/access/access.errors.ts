import { HttpException } from '@nestjs/common';
import type {
  AccessErrorCode,
  GrantInvalidReason,
  GrantTargetUnknownReason,
  ModelDefaultInvalidReason,
  ModelProviderInvalidReason,
  ModelPurpose,
} from '@overture-os/contracts';
import { apiError } from '../common/api-error';

/** HTTP status and constant message of each access error code (design-access.md, Error handling). */
const ANSWERS: Record<AccessErrorCode, { status: number; message: string }> = {
  MODEL_NOT_FOUND: { status: 404, message: 'Model not found' },
  MODEL_ID_TAKEN: { status: 409, message: 'Model id is taken' },
  MODEL_PROVIDER_INVALID: {
    status: 422,
    message: 'The model provider does not take this model',
  },
  MODEL_DEFAULT_INVALID: {
    status: 422,
    message: 'The default model is not a catalogue model of its purpose',
  },
  GRANT_NOT_FOUND: { status: 404, message: 'Grant not found' },
  GRANT_EXISTS: {
    status: 409,
    message: 'The holder already has this grant',
  },
  GRANT_TARGET_UNKNOWN: { status: 422, message: 'Grant target is unknown' },
  GRANT_INVALID: { status: 422, message: 'Grant is invalid' },
};

/** The answer of an access error code, body `ApiErrorSchema`; `reason` for the 422 codes. */
export function accessError(
  code: AccessErrorCode,
  reason?:
    | GrantInvalidReason
    | GrantTargetUnknownReason
    | ModelProviderInvalidReason
    | ModelDefaultInvalidReason,
): HttpException {
  const { status, message } = ANSWERS[code];
  return apiError(status, code, message, reason);
}

/**
 * An access error that names the refused model id in `model`: 409 MODEL_ID_TAKEN, 422 MODEL_PROVIDER_INVALID
 * (model-catalogue KD-3) and 422 MODEL_DEFAULT_INVALID, each with its `reason` when it has one.
 */
export function modelError(
  code: 'MODEL_ID_TAKEN' | 'MODEL_PROVIDER_INVALID' | 'MODEL_DEFAULT_INVALID',
  model: string,
  reason?: ModelProviderInvalidReason | ModelDefaultInvalidReason,
): HttpException {
  const answer = accessError(code, reason);
  return new HttpException(
    { ...(answer.getResponse() as object), model },
    answer.getStatus(),
  );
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
