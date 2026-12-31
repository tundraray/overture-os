'use client';

import { useEffect, useState, type RefObject } from 'react';

import type { ThreadGroup, ThreadListEntry } from '@overture-os/client';

import { useLogger } from '../../../app-platform';
import { focusShellTarget } from '../../../focus';
import {
  focusTargetAfterRemoval,
  focusTargetAmong,
} from '../../../history-focus';

/** Rows leaving the list, with the open conversation and the neighbour as they were before. */
type Removal = {
  ids: readonly string[];
  /** How many of them really leave: the server may refuse the rest. */
  count: number;
  openId: string | undefined;
  neighbour: HTMLElement | null;
};

/**
 * Focus after rows leave the list, by archiving or deletion: the composer when the open conversation left, else a row
 * the server refused, else the neighbour. The caller names the rows while they are still drawn, then how many leave;
 * focus moves once that many are gone, whichever of the answer and the redrawn list comes first.
 */
export function useFocusAfterRemoval({
  rootRef,
  groups,
  openThreadId,
}: {
  rootRef: RefObject<HTMLElement | null>;
  /** `undefined` while the list is not on screen. */
  groups: readonly ThreadGroup[] | undefined;
  openThreadId: string | undefined;
}): (entries: readonly ThreadListEntry[]) => (removedCount: number) => void {
  const logger = useLogger();
  const [removal, setRemoval] = useState<Removal | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !removal || !groups) return;

    const listedIds = new Set(
      groups.flatMap((group) => group.entries.map((entry) => entry.id)),
    );

    const { ids, count, openId, neighbour } = removal;
    const remaining = ids.filter((id) => listedIds.has(id));
    if (ids.length - remaining.length < count) return;

    setRemoval(null);

    if (
      openId !== undefined &&
      ids.includes(openId) &&
      !listedIds.has(openId)
    ) {
      focusShellTarget('composer', logger);
    } else if (remaining.length === 0 && neighbour?.isConnected) {
      neighbour.focus();
    } else {
      focusTargetAmong(root, remaining)?.focus();
    }
  }, [rootRef, removal, groups, logger]);

  return (entries) => {
    const ids = entries.map((entry) => entry.id);
    const root = rootRef.current;
    const neighbour = root && focusTargetAfterRemoval(root, ids);
    return (count) =>
      setRemoval({ ids, count, openId: openThreadId, neighbour });
  };
}
