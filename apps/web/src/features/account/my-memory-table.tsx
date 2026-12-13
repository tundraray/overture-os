'use client';

import { useTranslations } from 'next-intl';
import { accessApi } from '@/features/account/access-api';
import { MemoryTable } from '@/components/memory-table';
import { useReloadOnChange } from '@/components/session-task-list';
import { useResource } from '@/hooks/use-resource';

/**
 * The table of «My memory» (self-learning ME-02): the signed-in user's records with delete, history and revert, the
 * author shown as «you». The account page and the conversation's panel view «Memory» (chat-elements EL-12) draw this
 * one wiring. In the panel the records are read again on the conversation's changes, so a record an agent remembered
 * in its turn shows without a reload (AC-17.2).
 */
export function MyMemoryTable({
  threadId,
}: {
  /** The conversation whose changes read the records again; null — read on open only. */
  threadId: string | null;
}) {
  const t = useTranslations('account.memory');
  const memory = useResource(accessApi.memory, 'my-memory', 'account');
  useReloadOnChange(threadId, memory.reload);
  return (
    <MemoryTable
      caption={t('title')}
      memory={memory}
      empty={{ title: t('empty') }}
      remove={accessApi.deleteMemory}
      history={accessApi.memoryHistory}
      revert={accessApi.revertMemory}
      author="you"
    />
  );
}
