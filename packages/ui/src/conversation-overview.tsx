'use client';
import { useFormatter, useTranslations } from 'use-intl';
import {
  FileText as DocumentIcon,
  ClockArrowUp,
  FolderOpen,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type {
  AgentNode,
  Confirmation,
  DelayedMessage,
  DocumentSummary,
  ThreadFile,
} from '@overture-os/contracts';
import type { PanelTab } from '@overture-os/client';
import { askedByChat, waitingSource } from './waiting-title';
import { useWaitingTitle, useAgentDescription } from './use-waiting-title';
import { WAITING_GLYPH } from './tool-outcome';
import { ApprovalCardSummary } from './approval-card';
import { formatListTime, formatComingTime, formatFileSize } from './formats';
import { FileName, fileKindIcon } from './conversation-file';
import { entryText } from './message-tray';
import {
  OverviewList,
  OverviewWidget,
  RowLine,
  ROW_BUTTON,
  rowName,
  type WidgetItems,
} from './overview-widget';
import { cn } from './utils';
import { AgentRow, shownStatus, AGENT_ICON } from './agent-tree';
import type { OpenAgent } from './subagent-row';

/**
 * «Waiting for you»: the cards of the waiting stack in its order, each row the card's head without its details; a row
 * opens its card in the stack and moves the focus onto its head, Overview staying chosen.
 */
export function WaitingWidget({
  widget,
  rootAgentId,
  reveal,
}: {
  widget: WidgetItems<Confirmation>;
  rootAgentId: string | null;
  reveal: (decisionId: string) => void;
}) {
  const t = useTranslations('shell.panel.overview');
  const look = WAITING_GLYPH;
  return (
    <OverviewWidget
      Icon={look.Icon}
      tone={look.tone}
      heading={t('waiting')}
      widget={widget}
      count={(cards) => String(cards.length)}
    >
      {(cards) => (
        <OverviewList items={cards} keyOf={(card) => card.decisionId}>
          {(card) => (
            <WaitingRow
              decision={card}
              rootAgentId={rootAgentId}
              reveal={reveal}
            />
          )}
        </OverviewList>
      )}
    </OverviewWidget>
  );
}

function WaitingRow({
  decision,
  rootAgentId,
  reveal,
}: {
  decision: Confirmation;
  rootAgentId: string | null;
  reveal: (decisionId: string) => void;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const title = useWaitingTitle(decision);
  const source = waitingSource(
    askedByChat(decision, rootAgentId),
    decision,
    useAgentDescription(decision),
  );
  const at = formatListTime(format, decision.createdAt);
  const asks =
    source === null
      ? undefined
      : t.markup(source.key, { ...source.values, link: (chunks) => chunks });
  return (
    <button
      type="button"
      aria-label={rowName(title, asks ?? '', at)}
      onClick={() => reveal(decision.decisionId)}
      className={cn(ROW_BUTTON, 'py-1')}
    >
      <ApprovalCardSummary
        title={
          <>
            <span className="text-foreground min-w-0 flex-1 truncate text-ui">
              {title}
            </span>
            <time
              dateTime={decision.createdAt}
              className="text-muted-foreground shrink-0 text-caption tabular-nums"
            >
              {at}
            </time>
          </>
        }
        subtitle={asks}
      >
        {null}
      </ApprovalCardSummary>
    </button>
  );
}

/** «Documents»: newest first; a row opens the document's tab, the heading the view «Documents». */
export function DocumentsWidget({
  widget,
  threadId,
  onOpen,
  openDocument,
}: {
  widget: WidgetItems<DocumentSummary>;
  threadId: string;
  onOpen: ((button: HTMLElement) => void) | null;
  openDocument:
    | ((
        tab: Extract<PanelTab, { kind: 'document' }>,
        button: HTMLElement,
      ) => void)
    | null;
}) {
  const tViews = useTranslations('shell.panel.views');
  const format = useFormatter();
  return (
    <OverviewWidget
      Icon={DocumentIcon}
      heading={tViews('documents')}
      widget={widget}
      count={(documents) => String(documents.length)}
      onOpen={onOpen}
    >
      {(documents) => (
        <OverviewList
          items={documents}
          keyOf={(document) => String(document.id)}
        >
          {(document) => {
            const at = formatListTime(format, document.updatedAt);
            const row = (
              <RowLine
                icon={
                  <DocumentIcon
                    aria-hidden
                    className="text-muted-foreground size-3.5"
                  />
                }
                text={document.title}
                aside={at}
              />
            );
            if (openDocument === null) return row;
            return (
              <button
                type="button"
                aria-label={rowName(document.title, at)}
                onClick={(event) =>
                  openDocument(
                    {
                      kind: 'document',
                      threadId,
                      documentId: document.id,
                      name: document.title,
                    },
                    event.currentTarget,
                  )
                }
                className={ROW_BUTTON}
              >
                {row}
              </button>
            );
          }}
        </OverviewList>
      )}
    </OverviewWidget>
  );
}

/** «Scheduled»: the delayed messages by their send time; nothing presses — sending and deleting live above the composer. */
export function DelayedWidget({
  widget,
}: {
  widget: WidgetItems<DelayedMessage>;
}) {
  const t = useTranslations('shell.panel.overview');
  const tQueue = useTranslations('agents.queue');
  const tFormats = useTranslations('formats');
  const format = useFormatter();
  return (
    <OverviewWidget
      Icon={ClockArrowUp}
      heading={t('delayed')}
      widget={widget}
      count={(messages) => String(messages.length)}
    >
      {(messages) => (
        <OverviewList items={messages} keyOf={(message) => message.id}>
          {(message) => (
            <RowLine
              text={entryText(
                { text: message.text, files: message.files.length },
                tQueue('files', { count: message.files.length }),
              )}
              aside={formatComingTime(format, tFormats, message.sendAt)}
            />
          )}
        </OverviewList>
      )}
    </OverviewWidget>
  );
}

/** «Files»: newest first; a row opens its file as the view «Files» does, the heading the view itself. */
export function FilesWidget({
  widget,
  renderTarget,
  onOpen,
}: {
  widget: WidgetItems<ThreadFile>;
  renderTarget: (
    file: ThreadFile,
    className: string,
    children: ReactNode,
  ) => ReactNode;
  onOpen: ((button: HTMLElement) => void) | null;
}) {
  const tViews = useTranslations('shell.panel.views');
  const tFormats = useTranslations('formats');
  return (
    <OverviewWidget
      Icon={FolderOpen}
      heading={tViews('files')}
      widget={widget}
      count={(files) => String(files.length)}
      onOpen={onOpen}
    >
      {(files) => (
        <OverviewList items={files} keyOf={(file) => file.id}>
          {(file) => {
            const KindIcon = fileKindIcon(file.name);
            return renderTarget(
              file,
              ROW_BUTTON,
              <RowLine
                icon={
                  <KindIcon
                    aria-hidden
                    className="text-muted-foreground size-3.5"
                  />
                }
                text={
                  <span className="flex">
                    <FileName name={file.name} />
                  </span>
                }
                aside={formatFileSize(tFormats, file.size)}
              />,
            );
          }}
        </OverviewList>
      )}
    </OverviewWidget>
  );
}

/** «Agents»: every agent of the conversation in the tree's order, counted as the tree above the composer counts them. */
export function AgentsWidget({
  widget,
  onOpen,
}: {
  widget: WidgetItems<AgentNode>;
  onOpen: OpenAgent;
}) {
  const t = useTranslations('shell.panel.overview');
  return (
    <OverviewWidget
      Icon={AGENT_ICON}
      heading={t('agents')}
      widget={widget}
      count={(agents) => String(agents.length)}
      end={(agents) => {
        const running = agents.filter(
          (node) => shownStatus(node) === 'working',
        ).length;
        return running > 0 ? t('running', { count: running }) : null;
      }}
    >
      {(agents) => (
        <OverviewList items={agents} keyOf={(node) => node.agentId}>
          {(node) => <AgentRow node={node} onOpen={onOpen} />}
        </OverviewList>
      )}
    </OverviewWidget>
  );
}
