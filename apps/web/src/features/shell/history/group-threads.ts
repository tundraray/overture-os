import { type HistoryGroup, type ThreadListEntry } from '@overture-os/client';
export type { ThreadListEntry, ThreadOrigin } from '@overture-os/client';

export type ThreadGroup = HistoryGroup<ThreadListEntry>;

export type ActivitySources = {
  /** Server activity time (`ThreadSummary.updatedAt`). */
  lastMessageAt: Date | undefined;
  /** Local lift written when a reply starts (D-11). */
  activityAt: number | undefined;
};

/** Effective activity time of a thread: the later of its two sources; a thread with neither counts as active now. */
export function entryActivityAt(
  { lastMessageAt, activityAt }: ActivitySources,
  now: Date,
): number {
  const times = [lastMessageAt?.getTime(), activityAt].filter(
    (time) => time !== undefined,
  );
  return times.length > 0 ? Math.max(...times) : now.getTime();
}

export { adjacentThread } from '@overture-os/client';
