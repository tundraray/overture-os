'use client';

import { useEffect, useState } from 'react';

/** Whole seconds since `startedAt` (ms), ticking once a second while the caller is mounted. */
export function useSecondsSince(startedAt: number): number {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  return Math.floor(Math.max(0, now - startedAt) / 1000);
}
