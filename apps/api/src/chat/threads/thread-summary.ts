import type { RootSession } from '@overture-os/agents';
import type { ThreadSummary } from '@overture-os/contracts';

/**
 * A root session as the API shows it: its id is the conversation's, an empty title is `null` ("New chat"),
 * and so is the title of a deleted or untitled fork source.
 */
export function toThreadSummary(root: RootSession): ThreadSummary {
  const { forkedFrom } = root;
  return {
    id: root.rootId,
    title: root.title === '' ? null : root.title,
    createdAt: root.createdAt.toISOString(),
    updatedAt: root.updatedAt.toISOString(),
    forkable: root.forkable,
    forkedFrom:
      forkedFrom === null
        ? null
        : { ...forkedFrom, title: forkedFrom.title || null },
    forkCount: root.forkCount,
    notificationLevel: root.notificationLevel,
    pinned: root.pinnedAt !== null,
    sectionId: root.sectionId,
    archivedAt: root.archivedAt?.toISOString() ?? null,
    executor: root.executor,
  };
}
