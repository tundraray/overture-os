import type { ArgumentMetadata, PipeTransform } from '@nestjs/common';
import type { z, ZodType } from 'zod';

import { apiError } from './api-error';

/**
 * `value` parsed by `schema`; on failure 400 with `errorCode: 'VALIDATION_FAILED'` and one
 * `'<path>: <message>'` per issue — the answer of a body that fails its schema.
 */
export function parseOrValidationFailed<T extends ZodType>(
  schema: T,
  value: unknown,
): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) {
    return result.data;
  }

  throw apiError(
    400,
    'VALIDATION_FAILED',
    result.error.issues.map(
      (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
    ),
  );
}

/**
 * Validates a route argument against a zod schema from `@overture-os/contracts`.
 * Returns the parsed (transformed) data; on failure throws 400 VALIDATION_FAILED (`parseOrValidationFailed`).
 */
export class ZodValidationPipe<T extends ZodType> implements PipeTransform<
  unknown,
  z.output<T>
> {
  constructor(private readonly schema: T) {}

  transform(value: unknown, _metadata: ArgumentMetadata): z.output<T> {
    return parseOrValidationFailed(this.schema, value);
  }
}
