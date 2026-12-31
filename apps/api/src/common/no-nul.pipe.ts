import type { ArgumentMetadata, PipeTransform } from '@nestjs/common';

import { holdsNul } from '@overture-os/db';

import { apiError } from './api-error';

/** Refuses a body, a query or a path parameter that holds U+0000, which Postgres takes in no text: 400 VALIDATION_FAILED. */
export class NoNulPipe implements PipeTransform<unknown, unknown> {
  transform(value: unknown, { type }: ArgumentMetadata): unknown {
    if (holdsNul(value)) {
      throw apiError(400, 'VALIDATION_FAILED', [`${type}: holds U+0000`]);
    }

    return value;
  }
}
