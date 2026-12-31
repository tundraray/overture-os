'use client';

import { useAuiState, type AssistantState } from '@assistant-ui/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import type { FeedAnnouncer } from '@overture-os/client';

import { thoughtOf } from './thought-of';

/** The least time a thought stands before the next one takes its place, ms. */
const THOUGHT_HOLD_MS = 2000;
/** The least time between two announced thoughts of a feed, ms. */
const ANNOUNCE_INTERVAL_MS = 10_000;

/** The texts of the reasoning a going turn stands on, in order; none for a message that is not running. */
export const thinkingOf = ({
  status,
  parts,
}: Pick<AssistantState['message'], 'status' | 'parts'>): string[] =>
  status?.type === 'running'
    ? parts.flatMap((part) =>
        part.type === 'reasoning' && part.status.type === 'running'
          ? [part.text]
          : [],
      )
    : [];

/** The thought of the latest reasoning that has one: the one before stands until the next reasoning has its own. */
export function useThought(
  thinking: (s: AssistantState) => readonly string[],
): string | null {
  const texts = useAuiState(useShallow(thinking));
  return useMemo(() => {
    for (const text of texts.toReversed()) {
      const thought = thoughtOf(text);
      if (thought !== null) return thought;
    }

    return null;
  }, [texts]);
}

/**
 * The thought the turn's line shows: one that directly follows another waits until that one has stood two seconds, then
 * the latest shows. No thought shows at once and ends the wait, so the first thought after it shows at once too.
 */
export function useHeldThought(thought: string | null): string | null {
  const [shown, setShown] = useState({ thought, stood: false });
  if (
    thought !== shown.thought &&
    (thought === null || shown.thought === null || shown.stood)
  ) {
    setShown({ thought, stood: false });
  }

  useEffect(() => {
    if (shown.thought === null) return;

    const timer = setTimeout(
      () => setShown((current) => ({ ...current, stood: true })),
      THOUGHT_HOLD_MS,
    );

    return () => clearTimeout(timer);
  }, [shown.thought]);

  return shown.thought;
}

/**
 * Announces a new thought at once, or once ten seconds have passed since the last announced one, then the latest; a
 * thought gone by then is not announced, nor is one equal to the last announced. No thought in between — a call, a text,
 * the turn's end — does not reset the time.
 */
export function useThoughtAnnouncements(
  announcer: FeedAnnouncer | null,
  thought: string | null,
): void {
  const announced = useRef<{ text: string; at: number } | null>(null);

  useEffect(() => {
    if (
      announcer === null ||
      thought === null ||
      thought === announced.current?.text
    ) {
      return;
    }

    const announce = () => {
      announced.current = { text: thought, at: Date.now() };
      announcer.getState().announce('announce.thought', { thought });
    };

    const wait =
      announced.current === null
        ? 0
        : announced.current.at + ANNOUNCE_INTERVAL_MS - Date.now();

    if (wait <= 0) {
      announce();
      return;
    }

    const timer = setTimeout(announce, wait);
    return () => clearTimeout(timer);
  }, [announcer, thought]);
}
