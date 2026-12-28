import { useEffect, type ReactNode } from 'react';
import {
  ChartNoAxesColumn,
  MessageSquare,
  TableOfContents,
} from 'lucide-react';
import { useTranslations } from 'use-intl';
import { type PanelStore, type PanelTab } from '@overture-os/client';
import type { ThreadSummary } from '@overture-os/contracts';
import {
  ConversationOutline,
  useConversationOutline,
  useConversationForks,
  ForksMenu,
  ForksMenuItems,
  ForksOverview,
  itemsOfResource,
  isMobileViewport,
  PANEL_BESIDE_QUERY,
  selectedPillElement,
  WorkspaceTabs,
} from '@overture-os/ui';

import { PanelVisualization, type OpenThreadById } from './visualization';

const views: readonly PanelTab[] = [{ kind: 'outline' }];

type OpenThread = (thread: ThreadSummary) => void;

function ForkItems({
  thread,
  openThread,
}: {
  thread: ThreadSummary;
  openThread: OpenThread;
}) {
  const forks = useConversationForks(
    thread.id,
    thread.forkCount,
    window.desktop.getThreadForks,
  );
  return (
    <ForksMenuItems
      forks={forks}
      link={(fork) => <button type="button" onClick={() => openThread(fork)} />}
    />
  );
}

export function ThreadForksMenu({
  thread,
  openThread,
}: {
  thread: ThreadSummary;
  openThread: OpenThread;
}) {
  return (
    <ForksMenu count={thread.forkCount}>
      <ForkItems thread={thread} openThread={openThread} />
    </ForksMenu>
  );
}

function Branches({
  thread,
  openThread,
}: {
  thread: ThreadSummary;
  openThread: OpenThread;
}) {
  const forks = useConversationForks(
    thread.id,
    thread.forkCount,
    window.desktop.getThreadForks,
  );
  return (
    <ForksOverview
      widget={itemsOfResource(forks, (list) => list.threads)}
      renderLink={(fork, props) => (
        <button type="button" {...props} onClick={() => openThread(fork)} />
      )}
    />
  );
}

function Outline({
  threadId,
  showMessage,
}: {
  threadId: string | null;
  showMessage: (seq: number) => void;
}) {
  const outline = useConversationOutline(
    threadId,
    window.desktop.getThreadOutline,
  );
  const { reload } = outline;
  useEffect(() => {
    if (threadId === null) return;
    return window.desktop.onEvent((source, event) => {
      if (source !== threadId) return;
      if (
        event.type === 'ready' ||
        (event.type === 'change' &&
          event.data.threadId === threadId &&
          (event.data.kind === 'state' ||
            event.data.kind === 'entries' ||
            event.data.kind === 'documents'))
      )
        reload();
    });
  }, [threadId, reload]);
  return <ConversationOutline outline={outline} showMessage={showMessage} />;
}

export function ConversationPanel({
  thread,
  panel,
  openById,
  hide,
  openThread,
  showMessage,
  besideTitle,
  renderBeside,
}: {
  besideTitle: (id: string) => string;
  renderBeside: (id: string, close: () => void) => ReactNode;
  thread: ThreadSummary | null;
  panel: PanelStore;
  openById: OpenThreadById;
  hide: () => void;
  openThread: OpenThread;
  showMessage: (seq: number, focus: boolean) => void;
}) {
  const t = useTranslations('shell.panel');
  return (
    <WorkspaceTabs
      panel={panel}
      views={views}
      focusBeside={() =>
        document
          .querySelector<HTMLElement>('[data-shell-focus="beside-composer"]')
          ?.focus()
      }
      presentation={(tab) =>
        tab.kind === 'visualization'
          ? { label: tab.name, icon: <ChartNoAxesColumn aria-hidden /> }
          : tab.kind === 'beside'
            ? {
                label: besideTitle(tab.threadId),
                icon: <MessageSquare aria-hidden />,
              }
            : {
                label: t('views.outline'),
                icon: <TableOfContents aria-hidden />,
              }
      }
      close={(key) => {
        panel.close(key);
        requestAnimationFrame(() => selectedPillElement()?.focus());
      }}
      onHide={hide}
    >
      {(tab, close) =>
        tab?.kind === 'visualization' ? (
          <PanelVisualization tab={tab} onClose={close} openThread={openById} />
        ) : tab?.kind === 'beside' ? (
          renderBeside(tab.threadId, close)
        ) : tab?.kind === 'outline' ? (
          <Outline
            key={thread?.id}
            threadId={thread?.id ?? null}
            showMessage={(seq) => {
              const mobile = isMobileViewport();
              if (mobile) hide();
              showMessage(seq, mobile);
            }}
          />
        ) : thread && thread.forkCount > 0 ? (
          <Branches
            thread={thread}
            openThread={(fork) => {
              if (!window.matchMedia(PANEL_BESIDE_QUERY).matches) hide();
              openThread(fork);
            }}
          />
        ) : (
          <p className="text-muted-foreground text-body">
            {t('overview.empty')}
          </p>
        )
      }
    </WorkspaceTabs>
  );
}
