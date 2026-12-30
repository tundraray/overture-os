import type { HttpException } from '@nestjs/common';

import { apiError } from '../common/api-error';

/**
 * A save whose body names another kind than the stored record: an ordinary validation failure, the
 * code `ZodValidationPipe` answers, because a record never changes kind.
 */
export function kindChangedError(): HttpException {
  return apiError(400, 'VALIDATION_FAILED', [
    'kind: a record never changes its kind',
  ]);
}
