'use client';

import { useEffect, useState } from 'react';

const SAVED_SHOWN_MS = 4000;

/** `true` for four seconds after `saved` becomes true: how long a save row says "Saved". */
export function useSavedShown(saved: boolean): boolean {
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    if (!saved) return;

    const timer = setTimeout(() => setExpired(true), SAVED_SHOWN_MS);

    return () => {
      clearTimeout(timer);
      setExpired(false);
    };
  }, [saved]);

  return saved && !expired;
}
