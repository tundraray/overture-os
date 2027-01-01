'use client';

import { useCallback, useEffect, useRef } from 'react';

/**
 * Runs what a finished request changes on the screen that sent it, its address or its unsaved hold, only while that
 * screen is still mounted: by the time of the answer the user may be on another one.
 */
export function useFollowUp(): (follow: () => void) => void {
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  return useCallback((follow) => {
    if (mounted.current) follow();
  }, []);
}
