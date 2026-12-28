'use client';

import { WaitingStackView, type WaitingStackModel } from '@overture-os/ui';
import { useShellServices } from '@/lib/shell/shell-services';
import { useFeed } from '@/features/chat/feed/feed-context';
import type { FeedView } from '@/features/chat/feed/to-feed';

export function WaitingStack({
  view,
  stack,
}: {
  view: FeedView | null;
  stack: WaitingStackModel;
}) {
  const feed = useFeed();
  const { feedWidgets } = useShellServices().slots;
  if (!view || !feed) return null;
  return (
    <WaitingStackView
      stack={stack}
      rootAgentId={view.kind === 'thread' ? view.chat.rootAgentId : null}
      renderCard={(decision, byChat) => {
        const Card = feedWidgets[decision.kind].waiting;
        return (
          <Card
            confirmation={decision}
            byChat={byChat}
            onDecide={(answer) => feed.decide(decision.decisionId, answer)}
          />
        );
      }}
    />
  );
}
