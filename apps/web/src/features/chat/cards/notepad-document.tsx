'use client';

import {
  ArrowUpRight,
  CopyIcon,
  Hand,
  History,
  MessageSquareText,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { ThreadDocumentsView } from '@overture-os/contracts';
import {
  usePanelControls,
  type OpenCard,
} from '@/features/chat/cards/compact-card';
import {
  ArtifactCard,
  type ArtifactCardLine,
} from '@/components/assistant-ui/elements/artifact-card';
import { ArrivingArea } from '@/components/arriving-area';
import { useReloadOnChange } from '@/components/session-task-list';
import { ShellLink } from '@/components/shell-link';
import { TabState } from '@/components/tab-state';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  isBeingWritten,
  writingDirectly,
} from '@/features/chat/cards/document-access';
import { ROW_BUTTON } from '@/features/chat/cards/document-editor';
import { useVersionAuthor } from '@/features/chat/cards/document-versions';
import {
  DocumentError,
  useCopyText,
  useDocumentView,
  Writing,
} from '@/features/chat/cards/document-view';
import { ArrivingMarkdown } from '@/features/chat/content/document-markdown';
import {
  useFeedSelector,
  useFeedStoreSelector,
} from '@/features/chat/feed/feed-context';
import {
  arrivingTextOf,
  feedThreadIdOf,
  type DocumentPartData,
  type NewDocumentData,
} from '@/features/chat/feed/to-feed';
import { useResource, type Resource } from '@/hooks/use-resource';
import { formatListTime } from '@/i18n/formats';
import { documentPath } from '@/lib/shell-route';
import { useConversationFeed } from '@/lib/shell/main-view-state';
import { useShellServices } from '@/lib/shell/shell-services';
import { cn } from '@/lib/utils';

const NO_DOCUMENTS: ThreadDocumentsView = { documents: [] };

/** The conversation's documents of every run; a null `threadId` reads as none, without a request. */
export function useThreadDocuments(
  threadId: string | null,
): Resource<ThreadDocumentsView> {
  const { apiClient } = useShellServices();
  const documents = useResource(
    () =>
      threadId === null
        ? Promise.resolve(NO_DOCUMENTS)
        : apiClient.getThreadDocuments(threadId),
    threadId ?? '',
    'agents',
  );
  useReloadOnChange(threadId, documents.reload);
  return documents;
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

/**
 * A notepad document in the feed (artifact-card.md): its title and "Document · v{version} · {time}", "Writing… · {N}
 * characters" while the run writes it, the proposal's line while one waits; the whole card opens the document's tab.
 * While the chat agent writes a part of the document, whichever turn the card stands in, the part's text arrives under
 * the line. A document without a number yet, a deleted one and an inherited one — which stays in the source conversation
 * and is not read — do not open.
 */
export function DocumentCompact({
  data,
  onOpen,
}: {
  data: DocumentPartData | NewDocumentData;
  onOpen: OpenCard;
}) {
  const t = useTranslations('chat');
  const tAgents = useTranslations('agents');
  const format = useFormatter();
  const controls = usePanelControls();
  const threadId = useFeedSelector((state) => feedThreadIdOf(state.view), null);
  /** The number of a document this conversation holds. */
  const ownId =
    data.documentId === null || data.inherited ? null : data.documentId;
  const added = useFeedSelector(
    (state) =>
      ownId !== null && state.view?.kind === 'thread'
        ? arrivingTextOf(state.draft, ownId)
        : null,
    null,
  );
  // The list is first read once the document has its number, so a new document is never missing from an older read.
  const listThreadId = ownId === null ? null : threadId;
  const listed = useThreadDocuments(listThreadId).data?.documents;
  const read = listed?.find((document) => document.id === ownId) ?? null;
  const gone = listThreadId !== null && listed !== undefined && read === null;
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
        {(text) => <ArrivingMarkdown text={text} />}
      </ArrivingArea>
    </ArtifactCard>
  );
}

/**
 * The tab "Documents" (UXRD DC-02, feed-widgets FW-01): the conversation's documents, newest first; a document opens as
 * its own tab (feed-widgets KD-1).
 */
export function DocumentsTab({
  threadId,
  documents,
}: {
  threadId: string | null;
  documents: Resource<ThreadDocumentsView>;
}) {
  const { panel } = useShellServices();
  if (documents.status === 'loading' && documents.data === undefined)
    return <TextSkeleton />;
  if (documents.data === undefined)
    return <DocumentError onRetry={documents.reload} />;
  return (
    <DocumentList
      documents={documents.data}
      onOpen={({ id, title }, button) => {
        if (threadId !== null)
          panel.open(
            threadId,
            { kind: 'document', threadId, documentId: id, name: title },
            button,
          );
      }}
    />
  );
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
export function DocumentTab({
  documentId,
  draftKey,
  onClose,
}: {
  documentId: number;
  /** The panel tab's key: the draft's and the leave hold's key. */
  draftKey: string;
  onClose: () => void;
}) {
  const t = useTranslations('agents.documents');
  const tChat = useTranslations('chat');
  const copyText = useCopyText();
  const {
    resource,
    lost,
    onText,
    returnRef,
    openVersions,
    comments,
    commentsRef,
    content,
  } = useDocumentView({ documentId, draftKey });
  // A document of a trainer's conversation is not in Space: it has no page to share or delete it on.
  const inSpace = useFeedStoreSelector(
    useConversationFeed(),
    ({ view }) => view !== null && view.training === null,
    false,
  );
  return (
    <TabState resource={resource} gone="document" onClose={onClose}>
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
                <Button
                  variant="ghost"
                  size="sm"
                  className={ROW_BUTTON}
                  onClick={() => copyText(data.text)}
                >
                  <CopyIcon aria-hidden className="size-3.5" />
                  {tChat('copy')}
                </Button>
                {inSpace && (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <ShellLink
                          href={documentPath(data.id)}
                          aria-label={t('openPageLabel', { name: data.title })}
                          className={cn(
                            buttonVariants({
                              variant: 'ghost',
                              size: 'icon-sm',
                            }),
                            'text-muted-foreground hover:text-foreground ms-auto size-7 p-0 touch:size-9',
                          )}
                        />
                      }
                    >
                      <ArrowUpRight aria-hidden className="size-3.5" />
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      {t('openPage')}
                    </TooltipContent>
                  </Tooltip>
                )}
              </div>
            </>
          )}
          {content}
        </article>
      )}
    </TabState>
  );
}
