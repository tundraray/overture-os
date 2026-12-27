import {
  createSearchStore as createSearch,
  type SearchStore,
} from '@overture-os/client';
import { describeApiError } from '@/lib/api/api-request';
import type { FeedTargetStore } from '@/features/chat/feed/feed-target-store';
import type { logger as appLogger } from '@/lib/logger';
import type { PanelStore } from '@/lib/shell/panel-store';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';

type SearchLogger = Pick<typeof appLogger, 'info' | 'warn'>;

export type CreateSearchStoreInput = {
  api: Pick<ThreadsApiClient, 'searchConversations'>;
  /** The shell's one feed target: every instance of the search store sets it (history-organisation KD-3). */
  feedTargets: Pick<FeedTargetStore, 'open'>;
  /** A match of a sub-agent opens that agent's tab in its conversation's panel. */
  panel: Pick<PanelStore, 'open'>;
  logger: SearchLogger;
  /** Searches only the archived conversations: the archive screen's instance (history-organisation KD-5). */
  archived?: boolean;
};

export function createSearchStore({
  api,
  feedTargets,
  panel,
  logger,
  archived = false,
}: CreateSearchStoreInput): SearchStore {
  return createSearch({
    api,
    archived,
    onError: (message, durationMs, error) =>
      logger.warn(message, { durationMs, ...describeApiError(error) }),
    onOpen(match, position, scoped) {
      if (!match) {
        feedTargets.open(null);
        return;
      }
      if (match.place === 'title') {
        // A title match opens its conversation as usual: no feed target, so the open is logged here (DD §Security).
        logger.info('conversation search match opened', {
          place: match.place,
          position,
          found: true,
        });
        feedTargets.open(null);
        return;
      }
      // Focus is left to the found place, which the agent's feed focuses once it is drawn.
      if (match.agent !== null)
        panel.open(
          match.threadId,
          { kind: 'agent', ...match.agent },
          null,
          null,
        );
      feedTargets.open({
        kind: 'place',
        source:
          match.agent === null
            ? { kind: 'thread', threadId: match.threadId }
            : { kind: 'agent', agentId: match.agent.agentId },
        seq: match.seq,
        callId: match.callId,
        opener: !scoped
          ? { kind: 'search', place: match.place, position }
          : { kind: 'find', position },
      });
    },
  });
}
