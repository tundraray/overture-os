'use client';

import { useState } from 'react';

/** A dialog over a record of a table. It keeps its record while it closes, so its content stays during the exit animation. */
export function useRecordDialog<Item>() {
  const [state, setState] = useState<{ open: boolean; record: Item | null }>({
    open: false,
    record: null,
  });

  return {
    ...state,
    /** `null` opens the dialog for a new record. */
    show: (record: Item | null): void => setState({ open: true, record }),
    onOpenChange: (open: boolean): void =>
      setState((current) => ({ ...current, open })),
  };
}
