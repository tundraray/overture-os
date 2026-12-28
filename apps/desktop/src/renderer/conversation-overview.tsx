import { useState, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import type {
  ThreadDocumentsView,
  ThreadSummary,
} from '@overture-os/contracts';
import type { PanelStore } from '@overture-os/client';
import {
  AgentsWidget,
  ConversationMeterLine,
  DelayedWidget,
  DocumentsWidget,
  FilesWidget,
  GrantedToolsView,
  WaitingWidget,
  grantedToolItems,
  itemsOfResource,
  itemsOfView,
  orderAgents,
  openDecisions,
  widgetHidden,
  withNested,
  type Resource,
} from '@overture-os/ui';
import { FileTarget, useThreadFiles } from './conversation-files';
import type { Feed, createConversation } from './conversation';

export type OverviewRead = Pick<Feed, 'view' | 'error'> & {
  threadId: string;
  conversation: ReturnType<typeof createConversation>;
  reveal: (id: string) => void;
  compact?: () => Promise<void>;
};

export function ConversationOverview({
  thread,
  overview,
  panel,
  documents,
  branches,
  closeShelf,
}: {
  thread: ThreadSummary;
  overview: OverviewRead | null;
  panel: PanelStore;
  documents: Resource<ThreadDocumentsView>;
  branches: ReactNode;
  closeShelf: () => void;
}) {
  const t = useTranslations();
  const [notice, setNotice] = useState('');
  const [retrying, setRetrying] = useState(false);
  const retry = () => {
    if (!overview || retrying) return;
    setRetrying(true);
    void overview.conversation.reload().finally(() => setRetrying(false));
  };
  const read = {
    view: overview?.view ?? null,
    failed: overview?.error != null,
    retrying,
    retry,
  };
  const waiting = itemsOfView(read, (view) => openDecisions(view.decisions));
  const delayed = itemsOfView(read, (view) => view.delayed);
  const granted = grantedToolItems(read);
  const agents = itemsOfView(read, (view) =>
    withNested(orderAgents(view.agents)),
  );
  const docs = itemsOfResource(documents, (data) => data.documents);
  const files = itemsOfResource(
    useThreadFiles(thread.id),
    (data) => data.files,
  );
  const open = (tab: Parameters<PanelStore['open']>[1], el: HTMLElement) =>
    panel.open(thread.id, tab, el);
  const empty =
    thread.forkCount === 0 &&
    [waiting, agents, delayed, granted, docs, files].every(widgetHidden);
  return (
    <div className="flex w-full max-w-160 flex-col gap-2">
      <WaitingWidget
        widget={waiting}
        rootAgentId={read.view?.chat.rootAgentId ?? null}
        reveal={(id) => {
          closeShelf();
          overview?.reveal(id);
        }}
      />
      <AgentsWidget
        widget={agents}
        onOpen={(agent, el) => open({ kind: 'agent', ...agent }, el)}
      />
      <DocumentsWidget
        threadId={thread.id}
        widget={docs}
        openDocument={open}
        onOpen={(el) => open({ kind: 'documents' }, el)}
      />
      <FilesWidget
        widget={files}
        onOpen={(el) => open({ kind: 'files' }, el)}
        renderTarget={(file, className, children) => (
          <FileTarget file={file} className={className}>
            {children}
          </FileTarget>
        )}
      />
      <DelayedWidget widget={delayed} />
      {branches}
      {overview && (
        <GrantedToolsView
          widget={granted}
          revokeTool={(tool) =>
            overview.conversation.revokeTool(thread.id, tool)
          }
          stillGranted={overview.conversation.isGranted}
          onRevoked={(tool) => setNotice(t('announce.toolRevoked', { tool }))}
        />
      )}
      {empty && (
        <p className="text-muted-foreground text-body">
          {t('shell.panel.overview.empty')}
        </p>
      )}
      <ConversationMeterLine chat={read.view?.chat ?? null} />
      <span role="status" className="sr-only">
        {notice}
      </span>
    </div>
  );
}
