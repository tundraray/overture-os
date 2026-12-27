'use client';

import { ArchivedStrip as Strip } from '@overture-os/ui';
import { focusShellTarget } from '@/lib/focus';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { useRestoreFromArchive } from '@/lib/shell/use-restore-from-archive';

export function ArchivedStrip() {
  const threadId = useFeedSelector(
    (state) =>
      state.view?.kind === 'thread' && state.view.thread.archivedAt !== null
        ? state.view.threadId
        : null,
    null,
  );
  const restore = useRestoreFromArchive();
  if (threadId === null) return null;
  return (
    <Strip
      key={threadId}
      threadId={threadId}
      restore={restore}
      focusComposer={() => focusShellTarget('composer')}
    />
  );
}
