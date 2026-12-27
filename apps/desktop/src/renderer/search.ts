import { useLayoutEffect, useRef, type RefObject } from 'react';
import { seqPartId } from '@overture-os/client';
import type { createConversation, Feed } from './conversation';

type Target = { seq: number };

export function useSearchTarget(
  target: Target | null,
  active: boolean,
  { view, error }: Feed,
  scroller: RefObject<HTMLDivElement | null>,
  follow: RefObject<boolean>,
  conversation: ReturnType<typeof createConversation>,
) {
  const visited = useRef<Target | null>(null);
  const first = view?.entries[0]?.seq;
  const hasOlder = view?.hasOlder;
  useLayoutEffect(() => {
    if (
      !active ||
      !target ||
      visited.current === target ||
      first === undefined ||
      error
    )
      return;
    if (hasOlder && first > target.seq) {
      void conversation.earlier();
      return;
    }
    const message = scroller.current?.querySelector<HTMLElement>(
      `[data-message-id="${seqPartId(target.seq)}"]`,
    );
    if (!message) return;
    visited.current = target;
    follow.current = false;
    message.tabIndex = -1;
    message.focus({ preventScroll: true });
    message.scrollIntoView({ block: 'center' });
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      message.animate(
        [
          { backgroundColor: 'var(--state-active)' },
          { backgroundColor: 'transparent' },
        ],
        { duration: 1600 },
      );
  }, [active, target, first, hasOlder, error, scroller, follow, conversation]);
}
