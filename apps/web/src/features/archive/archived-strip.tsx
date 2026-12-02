'use client';

import { useState } from 'react';
import { ArchiveIcon, Loader2Icon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { focusShellTarget } from '@/lib/focus';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { useRestoreFromArchive } from '@/features/shell/history/use-restore-from-archive';

/**
 * HO-08: the row «Archived» above everything over the composer of an archived conversation (message-queue.md, variant
 * «В архиве»). It follows the conversation's summary, which the live `summary` re-reads, so it comes and goes after an
 * action on another device too. "Restore" shows a spinner until the summary drops the mark; focus goes to the composer.
 */
export function ArchivedStrip() {
  const t = useTranslations('chat.archived');
  const threadId = useFeedSelector(
    (state) =>
      state.view?.kind === 'thread' && state.view.thread.archivedAt !== null
        ? state.view.threadId
        : null,
    null,
  );
  const restore = useRestoreFromArchive();
  const [restoring, setRestoring] = useState(false);

  if (threadId === null) return null;

  const onRestore = async (): Promise<void> => {
    setRestoring(true);
    if (await restore(threadId)) {
      focusShellTarget('composer');
      return;
    }
    setRestoring(false);
  };

  return (
    <section
      aria-label={t('region')}
      className="flex h-9 shrink-0 items-center gap-2 rounded-lg border border-border bg-surface-raised px-3"
    >
      <ArchiveIcon aria-hidden className="size-3.5 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-sm text-foreground">
        {t('label')}
      </span>
      <Button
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
