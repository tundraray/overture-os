import { desktopPanelViews } from './panel-views';
import { useEffect, type ReactNode } from 'react';
import {
  ChartNoAxesColumn,
  FileText,
  Files,
  FolderOpen,
  MessageSquare,
  TableOfContents,
} from 'lucide-react';
import { useTranslations } from 'use-intl';
import { tabKey, type PanelStore, type PanelTab } from '@overture-os/client';
import type { ThreadSummary } from '@overture-os/contracts';
import {
  ConversationOutline,
  fileKindIcon,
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

import { isHeld, useDocumentPlatform } from '@overture-os/ui';
import {
  ConversationOverview,
  type OverviewRead,
} from './conversation-overview';
import {
  DocumentTab,
  DocumentsTab,
  useThreadDocuments,
} from './conversation-documents';
import { FilePanelContext, FilesTab, FileTab } from './conversation-files';
import { AgentConversation } from './agent-conversation';
import { AGENT_ICON } from '@overture-os/ui';
import { useRetryOnReady } from './retry-on-ready';
import type { FeedTarget } from './search';
import { PanelVisualization, type OpenThreadById } from './visualization';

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
  useRetryOnReady(forks);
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
  connected,
  thread,
  panel,
  openById,
  hide,
  openThread,
  showMessage,
  besideTitle,
  renderBeside,
  agentTarget,
  overview,
}: {
  connected: boolean;
  agentTarget: FeedTarget;
  overview: OverviewRead | null;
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
  const threadId = thread?.id ?? null;
  const documents = useThreadDocuments(threadId);
  const { leaveGuard, editDrafts } = useDocumentPlatform();
  const views = desktopPanelViews(!!documents.data?.documents.length);
  const open = (tab: PanelTab, opener: HTMLElement) =>
    panel.open(threadId, tab, opener);
  const closeShelf = () => {
    if (!window.matchMedia(PANEL_BESIDE_QUERY).matches) hide();
  };
  return (
    <FilePanelContext value={threadId ? { threadId, open } : null}>
      <WorkspaceTabs
        panel={panel}
        views={views}
        focusBeside={() =>
          document
            .querySelector<HTMLElement>('[data-shell-focus="beside-composer"]')
            ?.focus()
        }
        presentation={(tab) => {
          switch (tab.kind) {
            case 'document':
              return { label: tab.name, icon: <FileText aria-hidden /> };
            case 'file': {
              const Icon = fileKindIcon(tab.name);
              return { label: tab.name, icon: <Icon aria-hidden /> };
            }
            case 'documents':
              return {
                label: t('views.documents'),
                icon: <Files aria-hidden />,
              };
            case 'files':
              return {
                label: t('views.files'),
                icon: <FolderOpen aria-hidden />,
              };
            case 'agent':
              return { label: tab.name, icon: <AGENT_ICON aria-hidden /> };
            case 'visualization':
              return {
                label: tab.name,
                icon: <ChartNoAxesColumn aria-hidden />,
              };
            case 'beside':
              return {
                label: besideTitle(tab.threadId),
                icon: <MessageSquare aria-hidden />,
              };
            default:
              return {
                label: t('views.outline'),
                icon: <TableOfContents aria-hidden />,
              };
          }
        }}
        close={(key) => {
          const close = () => {
            panel.close(key);
            editDrafts.dropCancelled(key);
            requestAnimationFrame(() => selectedPillElement()?.focus());
          };
          if (!isHeld(leaveGuard.getState(), key)) close();
          else
            void leaveGuard.confirmLeave(key).then((leave) => {
              if (leave) close();
            });
        }}
        onHide={hide}
      >
        {(tab, close) =>
          tab?.kind === 'document' ? (
            <DocumentTab
              key={tabKey(tab)}
              documentId={tab.documentId}
              threadId={tab.threadId}
              openThread={openById}
              draftKey={tabKey(tab)}
              onClose={close}
            />
          ) : tab?.kind === 'documents' ? (
            <DocumentsTab
              documents={documents}
              openDocument={(doc, button) =>
                threadId &&
                open(
                  {
                    kind: 'document',
                    threadId,
                    documentId: doc.id,
                    name: doc.title,
                  },
                  button,
                )
              }
            />
          ) : tab?.kind === 'file' ? (
            // Read once on opening, so a reconnect opens it anew.
            connected && (
              <FileTab
                key={tab.fileId}
                tab={tab}
                onClose={close}
                openThread={openById}
              />
            )
          ) : tab?.kind === 'files' ? (
            <FilesTab threadId={threadId} />
          ) : tab?.kind === 'agent' ? (
            <AgentConversation
              onClose={close}
              key={tab.agentId}
              tab={tab}
              connected={connected}
              panel={panel}
              owner={thread?.id ?? null}
              target={agentTarget}
              openThread={openById}
            />
          ) : tab?.kind === 'visualization' ? (
            <PanelVisualization
              tab={tab}
              onClose={close}
              openThread={openById}
            />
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
          ) : thread ? (
            <ConversationOverview
              key={thread.id}
              thread={thread}
              overview={overview}
              panel={panel}
              documents={documents}
              closeShelf={closeShelf}
              branches={
                thread.forkCount > 0 && (
                  <Branches
                    thread={thread}
                    openThread={(fork) => {
                      closeShelf();
                      openThread(fork);
                    }}
                  />
                )
              }
            />
          ) : (
            <p className="text-muted-foreground text-body">
              {t('overview.empty')}
            </p>
          )
        }
      </WorkspaceTabs>
    </FilePanelContext>
  );
}
