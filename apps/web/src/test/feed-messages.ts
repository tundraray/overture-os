import type { ThreadMessageLike } from '@assistant-ui/react';

import type { Draft } from '@/features/chat/feed/draft';
import {
  liveTail,
  settledFeed,
  type FeedView,
  type OptimisticEntry,
} from '@/features/chat/feed/to-feed';

/** The whole feed of a view in one list, without measured reasoning times. */
export function feedMessages(
  view: FeedView,
  draft: Draft | null = null,
  optimistic: readonly OptimisticEntry[] = [],
): ThreadMessageLike[] {
  const settled = settledFeed(view, new Map());
  return [...settled.messages, ...liveTail(settled, draft, optimistic)];
}
