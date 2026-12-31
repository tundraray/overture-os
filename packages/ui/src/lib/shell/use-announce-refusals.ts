'use client';

import { useEffect, useEffectEvent, useRef } from 'react';

import type { SendRefusal } from '@overture-os/contracts';

import type { Announcement } from '../../announcer-store';

import { useShellServices } from './shell-services';

/**
 * Politely announces a refusal that appears on a row, or changes, while the screen is open, once. The first rows the
 * screen has are what it opened with: their refusals are read with the rows and not announced. `rows` is `undefined`
 * until they are read; `phraseOf` gives the screen's own phrase.
 */
export function useAnnounceRefusals<
  Row extends { id: string; refusal: SendRefusal | null },
>(
  rows: readonly Row[] | undefined,
  phraseOf: (row: Row, refusal: SendRefusal) => Announcement,
): void {
  const { announcer } = useShellServices();
  const known = useRef<ReadonlyMap<string, SendRefusal | null> | null>(null);

  const announce = useEffectEvent((row: Row, refusal: SendRefusal) => {
    const { key, values } = phraseOf(row, refusal);
    announcer.getState().announce(key, values);
  });

  useEffect(() => {
    if (rows === undefined) return;

    const before = known.current;
    known.current = new Map(rows.map((row) => [row.id, row.refusal]));
    if (before === null) return;

    for (const row of rows) {
      if (row.refusal !== null && row.refusal !== before.get(row.id)) {
        announce(row, row.refusal);
      }
    }
  }, [rows]);
}
