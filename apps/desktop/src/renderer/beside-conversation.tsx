import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import {
  BesideHeading,
  TabClosed,
  TabLoading,
  useResource,
  TabError,
} from '@overture-os/ui';
import { threadRefusal } from '@overture-os/client';
import type { ThreadSummary } from '@overture-os/contracts';
import type { BesideDraft } from './chat';
import { ThreadDocumentsScope } from './conversation-documents';
import { useRetryOnReady } from './retry-on-ready';

export function BesideConversation({
  id,
  known,
  drafts,
  open,
  close,
  renderChat,
  remember,
}: {
  id: string;
  known?: ThreadSummary;
  remember: (thread: ThreadSummary) => void;
  drafts: Map<string, BesideDraft>;
  open: (thread: ThreadSummary) => void;
  close: () => void;
  renderChat: (
    thread: ThreadSummary,
    draft: BesideDraft,
    deleted: () => void,
    update: (thread: ThreadSummary) => void,
  ) => ReactNode;
}) {
  const t = useTranslations('shell.panel');
  const [changed, update] = useState<ThreadSummary>();
  const [missing, setMissing] = useState(false);
  const [draft] = useState(() => drafts.get(id) ?? { input: '' });
  useLayoutEffect(() => {
    drafts.set(id, draft);
  }, [id, drafts, draft]);
  const read = useResource(
    () => (known ? Promise.resolve(known) : window.desktop.getThread(id)),
    id,
    'beside conversation',
  );
  useRetryOnReady(read);
  const thread = changed ?? known ?? read.data;
  useEffect(() => {
    if (thread && thread !== known) remember(thread);
  }, [known, thread, remember]);
  if (missing || threadRefusal(read.error)?.code === 'THREAD_NOT_FOUND')
    return (
      <TabClosed text={t('gone', { item: 'conversation' })} onClose={close} />
    );
  if (!thread)
    return read.status === 'error' ? (
      <TabError text={t('loadError')} onRetry={read.reload} />
    ) : (
      <TabLoading />
    );
  return (
    <ThreadDocumentsScope threadId={id}>
      <BesideHeading
        title={thread.title ?? t('beside.untitled')}
        open={() => {
          close();
          open(thread);
        }}
      />
      <div className="min-h-0 flex-1">
        {renderChat(thread, draft, () => setMissing(true), update)}
      </div>
    </ThreadDocumentsScope>
  );
}
