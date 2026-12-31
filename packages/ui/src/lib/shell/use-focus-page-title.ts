'use client';

import { useEffect } from 'react';

import { focusShellTarget, useLogger } from '../index';

/** Focus lands on the page's title once the screen shows, and again when `recordId` names another record. */
export function useFocusPageTitle(recordId?: string | number): void {
  const logger = useLogger();

  useEffect(() => {
    focusShellTarget('page-title', logger);
  }, [recordId, logger]);
}
