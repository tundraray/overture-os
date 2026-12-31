'use client';

import { useState } from 'react';

/** A new matching search target opens its disclosure once, leaving the user free to close it. */
export function useOpenTarget<T>(
  mark: T | null,
  holdsTarget: (mark: T) => boolean,
): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => mark !== null && holdsTarget(mark));
  const [seen, setSeen] = useState(mark);
  if (mark !== seen) {
    setSeen(mark);
    if (mark !== null && holdsTarget(mark)) setOpen(true);
  }

  return [open, setOpen];
}
