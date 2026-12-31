'use client';

import { ArchiveIcon, Loader2Icon } from 'lucide-react';
import { useState } from 'react';
import { useTranslations } from 'use-intl';

import { useLogger } from '../../app-platform';
import { Button } from '../../button';
import { focusShellTarget } from '../../focus';
import { useRestoreFromArchive } from '../../lib/shell/use-restore-from-archive';
import { useFeedSelector } from '../chat/feed/feed-context';

/** Above the composer of an archived conversation: «Restore». */
export function ArchivedStrip() {
  const threadId = useFeedSelector(
    (state) =>
      state.view?.kind === 'thread' && state.view.thread.archivedAt !== null
        ? state.view.threadId
        : null,
    null,
  );

  return threadId === null ? null : (
    <Strip key={threadId} threadId={threadId} />
  );
}

/** After a successful restore the updated thread removes the strip. */
function Strip({ threadId }: { threadId: string }) {
  const logger = useLogger();
  const restore = useRestoreFromArchive();
  const t = useTranslations('chat.archived');
  const [restoring, setRestoring] = useState(false);

  async function onRestore() {
    setRestoring(true);
    if (await restore(threadId)) focusShellTarget('composer', logger);
    else setRestoring(false);
  }

  return (
    <section
      aria-label={t('region')}
      className="flex h-9 shrink-0 items-center gap-2 rounded-lg border border-border bg-surface-raised px-3"
    >
      <ArchiveIcon aria-hidden className="size-3.5 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-ui text-foreground">
        {t('label')}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 px-2.5 touch:h-7"
        aria-label={t('restoreName')}
        disabled={restoring}
        onClick={() => void onRestore()}
      >
        {restoring ? (
          <Loader2Icon aria-hidden className="size-3.5 animate-spin" />
        ) : (
          t('restore')
        )}
      </Button>
    </section>
  );
}
