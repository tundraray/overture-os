'use client';

import { describeApiError } from '@overture-os/client';
import { useMemo } from 'react';
import { isNotFound } from './admin-errors';
import { useLogger, type AppLogger } from './app-platform';
import type { ReadErrors } from './use-resource';

/** How a screen's failed read is told apart and logged: a 404 is an answer, anything else a failure. */
export const createReadErrors = (logger: AppLogger): ReadErrors => ({
  isNotFound,
  report(label, error) {
    if (isNotFound(error))
      logger.warn(`${label}: read found nothing`, describeApiError(error));
    else logger.error(`${label}: read failed`, describeApiError(error));
  },
});

export function useReadErrors(): ReadErrors {
  const logger = useLogger();
  return useMemo(() => createReadErrors(logger), [logger]);
}
