'use client';

import { useTranslations } from 'use-intl';
import { memoryApi } from '@overture-os/client';
import { useReadErrors } from '../../read-errors';
import { useReloadOnReconnect } from '../../lib/shell/use-reload-on-reconnect';
import { useResource } from '../../use-resource';
import { MemoryTable } from '../../memory-table';
import { useReloadOnThreadChange } from '../../session-task-list';

/**
 * The table of «My memory» (self-learning ME-02): the signed-in user's records with delete, history and revert, the
 * author shown as «you». The account page and the conversation's panel view «Memory» (chat-elements EL-12) draw this
 * one wiring. In the panel the records are read again on the conversation's changes, so a record an agent remembered
 * in its turn shows without a reload (AC-17.2).
 */
export function MyMemoryTable({
  threadId,
}: {
  /** The conversation whose changes read the records again; null — only the opening and the return of the connection do. */
  threadId: string | null;
}) {
  const t = useTranslations('account.memory');
  const memory = useResource(
    memoryApi.memory,
    'my-memory',
    'account',
    useReadErrors(),
  );
  useReloadOnThreadChange(threadId, memory.reload);
  useReloadOnReconnect(memory);
  return (
    <MemoryTable
      caption={t('title')}
      memory={memory}
      empty={{ title: t('empty') }}
      remove={memoryApi.deleteMemory}
      history={memoryApi.memoryHistory}
      revert={memoryApi.revertMemory}
      author="you"
    />
  );
}
