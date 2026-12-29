'use client';
import { useEffect, type ReactNode } from 'react';
import { useFormatter, useTranslations } from 'use-intl';
import { CopyIcon, Hand, History, MessageSquareText } from 'lucide-react';
import type {
  Document,
  ThreadDocumentsView,
  DocumentSummary,
} from '@overture-os/contracts';
import { useAppPlatform } from '../app-platform';
import { Button } from '../button';
import { useReloadOnThreadChange } from '../session-task-list';
import { Skeleton } from '../skeleton';
import { TabState } from '../tab-state';
import { formatListTime } from '../formats';
import { useResource, type ReadErrors, type Resource } from '../use-resource';
import { ArtifactCard, type ArtifactCardLine } from './artifact-card';
import { ArrivingArea } from './arriving-area';
import { useDocumentPlatform } from './document-platform';
import {
  useDocumentView,
  useCopyText,
  Writing,
  DocumentError,
} from './document-view';
import { ROW_BUTTON } from './document-editor';
import { writingDirectly, isBeingWritten, isEditable } from './document-access';
import { useVersionAuthor } from './document-versions';

import {
  spacePath,
  type DocumentCardData,
  type ShownDocument,
} from '@overture-os/client';
const noDocuments: ThreadDocumentsView = { documents: [] };

/** The first read waits for a thread; subsequent reads follow changes to that conversation. */
export function useConversationDocuments(
  threadId: string | null,
  read: (id: string) => Promise<ThreadDocumentsView>,
  errors: ReadErrors,
) {
  const resource = useResource(
    () => (threadId === null ? Promise.resolve(noDocuments) : read(threadId)),
    threadId ?? '',
    'documents',
    errors,
  );
  useReloadOnThreadChange(threadId, resource.reload);
  return resource;
}
export function DocumentCard({
  data,
  read,
  gone,
  added,
  controls,
  onOpen,
  renderArriving,
}: {
  data: DocumentCardData;
  read: DocumentSummary | null;
  gone: boolean;
  added: string | null;
  controls?: string;
  onOpen: ((button: HTMLElement, title: string) => void) | null;
  renderArriving: (text: string) => ReactNode;
}) {
  const t = useTranslations('chat');
  const tAgents = useTranslations('agents');
  const format = useFormatter();
  const ownId =
    data.documentId === null || data.inherited ? null : data.documentId;
  const title = read?.title ?? data.title;
  const writingLine = (chars: number): ArtifactCardLine => ({
    kind: 'writing',
    label: t('artifactCard.writing'),
    count: t('artifactCard.chars', { count: chars }),
  });
  const lineOf = (): ArtifactCardLine | null => {
    if (data.documentId === null) return writingLine(data.text.length);
    if (data.inherited)
      return { kind: 'meta', text: tAgents('report.inBranch') };
    if (gone) return { kind: 'meta', text: t('compactCard.documentDeleted') };
    if (read === null) return null;
    if (added !== null) return writingLine(read.chars + added.length);
    if (read.proposal !== null)
      return {
        kind: 'meta',
        text: t('compactCard.proposal'),
        icon: <Hand aria-hidden className="text-approval size-3.5 shrink-0" />,
      };
    if (writingDirectly(read)) return writingLine(read.chars);
    return {
      kind: 'meta',
      text: t('artifactCard.meta', {
        version: read.version,
        time: formatListTime(format, read.updatedAt),
      }),
    };
  };
  return (
    <ArtifactCard
      title={title}
      line={lineOf()}
      muted={gone}
      open={
        ownId === null || gone || onOpen === null
          ? null
          : {
              label: t('compactCard.openLabel', { name: title }),
              controls,
              onOpen: (button) => onOpen(button, title),
            }
      }
    >
      <ArrivingArea
        content={data.documentId === null ? data.text : added}
        className="border-border-hairline border-t px-3 py-2.5"
      >
        {renderArriving}
      </ArrivingArea>
    </ArtifactCard>
  );
}

function TextSkeleton() {
  return (
    <div aria-busy className="flex flex-col gap-2">
      {['w-11/12', 'w-5/6', 'w-2/3'].map((width) => (
        <Skeleton key={width} className={`h-4 ${width}`} />
      ))}
    </div>
  );
}

export function DocumentsListBody({
  documents,
  onOpen,
}: {
  documents: Resource<ThreadDocumentsView>;
  onOpen: (doc: DocumentSummary, button: HTMLElement) => void;
}) {
  if (documents.status === 'loading' && documents.data === undefined)
    return <TextSkeleton />;
  if (documents.data === undefined)
    return <DocumentError onRetry={documents.reload} />;
  return <DocumentList documents={documents.data} onOpen={onOpen} />;
}
function DocumentList({
  documents,
  onOpen,
}: {
  documents: ThreadDocumentsView;
  onOpen: (
    document: ThreadDocumentsView['documents'][number],
    button: HTMLElement,
  ) => void;
}) {
  const t = useTranslations('agents.documents');
  const format = useFormatter();
  const authorOf = useVersionAuthor();
  return (
    <ul
      aria-label={t('listLabel')}
      className="divide-border flex flex-col divide-y"
    >
      {documents.documents.map((document) => (
        <li key={document.id}>
          <button
            type="button"
            onClick={(event) => onOpen(document, event.currentTarget)}
            className="hover:bg-state-hover flex w-full flex-col gap-0.5 px-1 py-1.5 text-left touch:min-h-10 focus-inset"
          >
            <span className="flex w-full min-w-0 items-center justify-between gap-2">
              <span className="text-foreground min-w-0 truncate text-ui">
                {document.title}
              </span>
              {writingDirectly(document) && <Writing />}
            </span>
            <span className="text-muted-foreground w-full truncate text-caption">
              {document.description}
            </span>
            <span className="text-muted-foreground text-caption tabular-nums">
              {`${authorOf(document)} · ${formatListTime(format, document.updatedAt)}`}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The document's tab: its title, what may be done with it and the document itself, around the tab's shared states. */
export function DocumentTabBody({
  documentId,
  pageAction,
  draftKey,
  onShown,
  onClose,
}: {
  documentId: number;
  pageAction?: (data: Document) => ReactNode;
  /** The panel tab's key: the draft's and the leave hold's key. */
  draftKey: string;
  /** Takes the document and the version of it on screen each time they change; null — the document is gone. */
  onShown: (shown: ShownDocument | null) => void;
  onClose: () => void;
}) {
  const t = useTranslations('agents.documents');
  const {
    readErrors: { isNotFound },
  } = useDocumentPlatform();
  const tChat = useTranslations('chat');
  const copyText = useCopyText();
  const { navigate } = useAppPlatform();
  const {
    shown,
    resource,
    lost,
    onText,
    returnRef,
    openVersions,
    comments,
    commentsRef,
    content,
  } = useDocumentView({
    documentId,
    draftKey,
    onLeave: () => navigate(spacePath()),
  });
  const known = shown !== undefined;
  const title = shown?.title;
  const version = shown?.version ?? null;
  useEffect(() => {
    if (known) onShown(title === undefined ? null : { title, version });
  }, [known, title, version, onShown]);
  return (
    <TabState
      resource={resource}
      gone="document"
      isNotFound={isNotFound}
      onClose={onClose}
    >
      {(data) => (
        <article
          aria-label={data.title}
          className="flex min-w-0 flex-1 flex-col gap-1"
        >
          {onText && (
            <>
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="min-w-0 flex-1 text-heading font-semibold">
                  {data.title}
                </h2>
                {isBeingWritten(data) && <Writing />}
              </div>
              <p className="text-muted-foreground text-caption font-medium">
                {data.description}
              </p>
              <div
                className="flex flex-wrap items-center gap-1 py-2"
                hidden={lost}
              >
                {comments !== null && (
                  <Button
                    ref={commentsRef}
                    variant="ghost"
                    size="sm"
                    className={ROW_BUTTON}
                    onClick={comments.open}
                  >
                    <MessageSquareText aria-hidden className="size-3.5" />
                    {t('comments.button', { count: comments.count })}
                  </Button>
                )}
                {isEditable(data) && (
                  <Button
                    ref={returnRef}
                    variant="ghost"
                    size="sm"
                    className={ROW_BUTTON}
                    onClick={openVersions}
                  >
                    <History aria-hidden className="size-3.5" />
                    {t('versions.open')}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className={ROW_BUTTON}
                  onClick={() => copyText(data.text)}
                >
                  <CopyIcon aria-hidden className="size-3.5" />
                  {tChat('copy')}
                </Button>
                {pageAction?.(data)}
              </div>
            </>
          )}
          {content}
        </article>
      )}
    </TabState>
  );
}
