'use client';

import { useEffect, useRef } from 'react';
import { RotateCwIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import { AgentTree, AgentTreeSkeleton } from '@/features/agents/agent-tree';
import { useShellServices } from '@/features/shell/shell-actions';
import { Button } from '@/components/ui/button';
import type { AgentListStore } from '@/features/agents/agent-list-store';
import { focusShellTarget } from '@/lib/focus';
import { PageContainer } from '@/components/page-container';

/**
 * Screen 2 "Agents" (UXRD): the agent tree with Loading, Default, Empty (MC-5), Error (MC-6) and
 * Partial. The store comes from the shell, so expansion and loaded pages outlive a visit to the screen.
 */
export function AgentsScreen({ store }: { store: AgentListStore }) {
  const { status, agents, nextCursor, loadingMore, loadMoreFailed, expanded } =
    useStore(store);
  const { libraryIndex } = useShellServices();
  const t = useTranslations('agents.list');

  useEffect(() => store.attach(), [store]);
  // The "From library" labels read the library list on every visit (KD-2).
  useEffect(() => {
    void libraryIndex.refresh();
  }, [libraryIndex]);

  // The last row left with its conversation while it held focus: the page title takes it (UXRD, focus order).
  const hadRows = useRef(false);
  useEffect(() => {
    const hasRows = status === 'ready' && agents.length > 0;
    if (
      hadRows.current &&
      !hasRows &&
      status === 'ready' &&
      document.activeElement === document.body
    ) {
      focusShellTarget('page-title');
    }
    hadRows.current = hasRows;
  }, [status, agents]);

  return (
    <PageContainer variant="wide">
      {(status === 'idle' || status === 'loading') && <AgentTreeSkeleton />}

      {status === 'error' && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-sm leading-5">
          <p role="alert">{t('loadFailed')}</p>
          <Button variant="outline" size="sm" onClick={() => void store.load()}>
            <RotateCwIcon aria-hidden />
            {t('retry')}
          </Button>
        </div>
      )}

      {status === 'ready' && agents.length === 0 && (
        <div className="flex flex-1 flex-col items-center justify-center gap-1 text-center text-sm leading-5">
          <p className="text-foreground font-medium">{t('empty')}</p>
          <p className="text-muted-foreground">{t('emptyHint')}</p>
        </div>
      )}

      {status === 'ready' && agents.length > 0 && (
        <AgentTree
          agents={agents}
          expanded={expanded}
          onToggle={store.toggle}
          hasMore={nextCursor !== null}
          loadingMore={loadingMore}
          loadMoreFailed={loadMoreFailed}
          onLoadMore={() => void store.loadMore()}
        />
      )}
    </PageContainer>
  );
}
