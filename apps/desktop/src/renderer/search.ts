import { useLayoutEffect, useRef, type RefObject } from 'react';
import { seqPartId } from '@overture-os/client';
import type { createConversation, Feed } from './conversation';

export type ChatTarget = { seq: number } | 'composer' | null;

export function useSearchTarget(
  target: ChatTarget,
  active: boolean,
  { view, error }: Feed,
  scroller: RefObject<HTMLDivElement | null>,
  follow: RefObject<boolean>,
  conversation: ReturnType<typeof createConversation>,
) {
  const visited = useRef<ChatTarget>(null);
  const first = view?.entries[0]?.seq;
  const hasOlder = view?.hasOlder;
  useLayoutEffect(() => {
    if (
      !active ||
      !target ||
      target === 'composer' ||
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
