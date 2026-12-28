import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { createSearchStore, matchKey, seqPartId } from '@overture-os/client';
import type { ConversationMatch } from '@overture-os/contracts';
import {
  isShortcutBlocked,
  matchShortcut,
  openConversationFind,
} from '@overture-os/ui';
import type { HistoryEntry } from '@overture-os/contracts';

export type ChatTarget = { seq: number; focus?: boolean } | 'composer' | null;

type MessageMatch = ConversationMatch & { seq: number };
export type FeedTarget = ChatTarget | MessageMatch;

export function isMessageMatch(
  match: ConversationMatch,
): match is MessageMatch {
  return match.seq !== null && match.place !== 'title';
}

export function useConversationFind(threadId: string | null) {
  const [store] = useState(() => createSearchStore({ api: window.desktop }));
  useEffect(() => store.clear, [store]);
  useEffect(() => {
    if (!threadId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        matchShortcut(event) !== 'find-in-conversation' ||
        isShortcutBlocked(event)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      openConversationFind(store, threadId);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [store, threadId]);

  const target = useSyncExternalStore(store.subscribe, () => {
    const state = store.getState();
    if (!threadId || state.threadId !== threadId) return undefined;
    const match = state.matches.find(
      (item) => matchKey(item) === state.openedKey,
    );
    return match && isMessageMatch(match) ? match : null;
  });
  return { store, target };
}

export function useSearchTarget(
  target: FeedTarget,
  active: boolean,
  {
    view,
    error,
  }: {
    view: { entries: readonly HistoryEntry[]; hasOlder: boolean } | null;
    error: unknown;
  },
  scroller: RefObject<HTMLDivElement | null>,
  follow: RefObject<boolean>,
  conversation: { earlier(): Promise<void> },
) {
  const visited = useRef<ChatTarget>(null);
  const first = view?.entries[0]?.seq;
  const last = view?.entries.at(-1)?.seq;
  const waitingForTarget =
    target !== null &&
    target !== 'composer' &&
    last !== undefined &&
    target.seq > last;
  const hasOlder = view?.hasOlder;
  useLayoutEffect(() => {
    if (
      !active ||
      !target ||
      target === 'composer' ||
      first === undefined ||
      waitingForTarget ||
      error
    )
      return;
    const inConversation = 'place' in target;
    if (!inConversation && visited.current === target) return;
    if (hasOlder && first > target.seq) {
      void conversation.earlier();
      return;
    }
    const callId = inConversation ? target.callId : null;
    const message = scroller.current?.querySelector<HTMLElement>(
      callId
        ? '[data-call-id="' + CSS.escape(callId) + '"]'
        : `[data-message-id="${seqPartId(target.seq)}"]`,
    );
    if (!message) {
      if (callId && hasOlder) void conversation.earlier();
      return;
    }
    follow.current = false;
    if (inConversation) {
      message.dataset.searchTarget = '';
      if (
        !document.activeElement?.closest(
          '[data-shell-focus="conversation-find"]',
        )
      ) {
        message.tabIndex = -1;
        message.focus({ preventScroll: true });
      }
      message.scrollIntoView({ block: 'start' });
      return () => {
        delete message.dataset.searchTarget;
      };
    }
    visited.current = target;
    if (target.focus !== false) {
      message.tabIndex = -1;
      message.focus({ preventScroll: true });
    }
    message.scrollIntoView({ block: 'center' });
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      message.animate(
        [
          { backgroundColor: 'var(--state-active)' },
          { backgroundColor: 'transparent' },
        ],
        { duration: 1600 },
      );
  }, [
    active,
    target,
    first,
    hasOlder,
    waitingForTarget,
    error,
    scroller,
    follow,
    conversation,
  ]);
}
