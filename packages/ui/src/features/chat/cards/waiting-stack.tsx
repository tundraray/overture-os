'use client';

import type { FeedView } from '@overture-os/client';
import {
  WaitingStackView,
  type WaitingStackModel,
} from '../../../waiting-stack';
import { useShellServices } from '../../../lib/shell/shell-services';
import { useFeed } from '../feed/feed-context';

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
