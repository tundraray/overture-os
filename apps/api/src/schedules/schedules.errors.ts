import type { HttpException } from '@nestjs/common';

import { apiError } from '../common/api-error';

/** 400 VALIDATION_FAILED with the problem, in the form `ZodValidationPipe` answers. */
export function invalidSchedule(problem: string): HttpException {
  return apiError(400, 'VALIDATION_FAILED', [problem]);
}
