import type { HistoryEntry } from '@overture-os/contracts';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import type { FeedSource } from '@/lib/shell/feed-source';

/** One history entry and whether a fork copied it from its source (KD-9 of create-and-test). */
type ReadEntry = { entry: HistoryEntry; inherited: boolean };

/**
 * The entry at `seq` of a feed's source, read as the one history page after `seq − 1` (feed-widgets KD-4): what an
 * item tab reads by its key. Null when no entry stands there.
 */
export async function readEntry(
  api: ThreadsApiClient,
  { source, seq }: { source: FeedSource; seq: number },
): Promise<ReadEntry | null> {
  const query = { afterSeq: seq - 1 };
  if (source.kind === 'agent') {
    const page = await api.getAgentPage(source.agentId, query);
    const entry = page.entries.find((candidate) => candidate.seq === seq);
    return entry === undefined ? null : { entry, inherited: false };
  }
  const view = await api.getConversation(source.threadId, query);
  const entry = view.entries.find((candidate) => candidate.seq === seq);
  const inheritedThrough = view.thread.forkedFrom?.throughSeq ?? 0;
  return entry === undefined
    ? null
    : { entry, inherited: seq <= inheritedThrough };
}
