'use client';

import { useEffect } from 'react';

import { useLogger } from '../../app-platform';
import { focusShellTarget } from '../../focus';

/** Focus lands on the page's title once the screen shows, and again when `recordId` names another record. */
export function useFocusPageTitle(recordId?: string | number): void {
  const logger = useLogger();

  useEffect(() => {
    focusShellTarget('page-title', logger);
  }, [recordId, logger]);
}
