'use client';

import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { TextMessagePartProvider } from '@assistant-ui/react';
import {
  CopyIcon,
  Hand,
  History,
  LoaderCircle,
  Pencil,
  PencilOff,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type {
  Document,
  DocumentSummary,
  ThreadDocumentsView,
} from '@overture-os/contracts';
import {
  usePanelControls,
  type OpenCard,
} from '@/features/chat/cards/compact-card';
import {
  ArtifactCard,
  type ArtifactCardLine,
} from '@/components/assistant-ui/elements/artifact-card';
import { useReloadOnChange } from '@/components/session-task-list';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import {
  feedThreadIdOf,
  type DocumentPartData,
} from '@/features/chat/feed/to-feed';
import { visualizationLanguages } from '@/features/chat/inline-vis/inline-visualization';
import { MarkdownText } from '@/features/chat/content/markdown-text';
import { DocumentEditor } from '@/features/chat/cards/document-editor';
import {
  DocumentHistory,
  type HistoryView,
  type VersionMode,
} from '@/features/chat/cards/document-versions';
import {
  ProposalBlock,
  ProposalView,
} from '@/features/chat/cards/document-proposal';
import { useShellServices } from '@/lib/shell/shell-services';
import { TabState } from '@/components/tab-state';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { useResource, type Resource } from '@/hooks/use-resource';
import { formatListTime } from '@/i18n/formats';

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

/**
 * One document of the conversation; null when there is no conversation or no document to read, without a request.
 * Read again on every live change of the conversation: a finished document changes too (document-coediting KD-3).
 */
function useThreadDocument(
  threadId: string | null,
  documentId: number | null,
): Resource<Document | null> {
  const { apiClient } = useShellServices();
  const document = useResource<Document | null>(
    () =>
      threadId === null || documentId === null
        ? Promise.resolve(null)
        : apiClient.getThreadDocument(threadId, documentId),
    `${threadId ?? ''}|${documentId ?? ''}`,
    'agents',
  );
  // A document that failed to read — deleted included — is read again only by "Try again".
  const changing = documentId !== null && document.status !== 'error';
  useReloadOnChange(changing ? threadId : null, document.reload);
  return document;
}

/** MC-13 "Couldn't load the document" with "Retry", the same in the feed and in the panel. */
function DocumentError({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('agents.documents');
  return (
    <div className="flex flex-col items-center gap-3 py-6 text-center">
      <p className="text-foreground text-ui">{t('loadError')}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        {t('retry')}
      </Button>
    </div>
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

/**
 * A notepad document's Markdown: the answer's look, images only as their fallback link, the visualization code languages
 * (file-preview KD-7: a `.md` file shows through it too).
 */
export function DocumentMarkdown({ text }: { text: string }) {
  return (
    <TextMessagePartProvider text={text}>
      <MarkdownText
        imagesAsFallback
        componentsByLanguage={visualizationLanguages}
      />
    </TextMessagePartProvider>
  );
}

/**
 * The run writes the document directly: it is writing, no proposal waits and the user did not write its current
 * version (agent-report.md, part 8); after the user's edit, what the run writes comes as a proposal.
 */
const writingDirectly = (document: DocumentSummary): boolean =>
  document.writing && document.proposal === null && document.writer !== null;

/** "Writing" beside a document the run is still writing; not announced (agent-report.md, Accessibility). */
function Writing() {
  const t = useTranslations('agents.documents');
  return (
    <span className="text-muted-foreground flex shrink-0 items-center gap-1 text-caption">
      <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
      {t('writing')}
    </span>
  );
}

/**
 * A notepad document in the feed (artifact-card.md; chat-aui-model KD-8, MC-8): its title and "Document · v{version} ·
 * {time}", "Writing… · {N} characters" while the run writes it, the proposal's line while one waits (document-coediting
 * DE-08); the whole card opens the document's tab. A deleted document and an inherited one — which stays in the source
 * conversation and is not read (feed-widgets KD-1) — say so and do not open.
 */
export function DocumentCompact({
  data,
  onOpen,
}: {
  data: DocumentPartData;
  onOpen: OpenCard;
}) {
  const t = useTranslations('chat');
  const tAgents = useTranslations('agents');
  const format = useFormatter();
  const controls = usePanelControls();
  const threadId = useFeedSelector((state) => feedThreadIdOf(state.view), null);
  const documents = useThreadDocuments(data.inherited ? null : threadId);
  const listed = documents.data?.documents;
  const read =
    listed?.find((document) => document.id === data.documentId) ?? null;
  const gone = threadId !== null && listed !== undefined && read === null;
  const title = read?.title ?? data.title;
  const line: ArtifactCardLine | null = data.inherited
    ? { kind: 'meta', text: tAgents('report.inBranch') }
    : gone
      ? { kind: 'meta', text: t('compactCard.documentDeleted') }
      : read === null
        ? null
        : read.proposal !== null
          ? {
              kind: 'meta',
              text: t('compactCard.proposal'),
              icon: (
                <Hand aria-hidden className="text-approval size-3.5 shrink-0" />
              ),
            }
          : writingDirectly(read)
            ? {
                kind: 'writing',
                label: t('artifactCard.writing'),
                count: t('artifactCard.chars', { count: read.chars }),
              }
            : {
                kind: 'meta',
                text: t('artifactCard.meta', {
                  version: read.version,
                  time: formatListTime(format, read.updatedAt),
                }),
              };
  return (
    <ArtifactCard
      title={title}
      line={line}
      muted={gone}
      open={
        data.inherited || gone || onOpen === null
          ? null
          : {
              label: t('compactCard.openLabel', { name: title }),
              controls,
              onOpen: (button) => onOpen(button, title),
            }
      }
    />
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
              {`${document.writer ?? t('you')} · ${formatListTime(format, document.updatedAt)}`}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A save's or a restore's answer, shown over the read it answered until the next read replaces it (KD-4). */
type Answered = { over: Document | null | undefined; document: Document };

/** The tab's view besides «Edit», which a draft decides (design-web.md, State Transitions). */
type TabView = { name: 'document' } | { name: 'proposal' } | HistoryView;

/**
 * The document tab (agent-report.md, «Вкладка документа»; document-coediting DE-01 – DE-09): the view «Document» —
 * title, "Writing", description, the action row, the read-only line, the proposal block and the whole text, changing
 * in place on every live change — «Edit» while the tab has a draft (KD-1, Invariant 1), «Proposal», or «Versions» and
 * «Version»; FW-03 states around it. The view lives here, above `TabState`, so a successful "Try again" comes back to
 * it.
 */
export function DocumentTab({
  threadId,
  documentId,
  draftKey,
  onClose,
}: {
  threadId: string;
  documentId: number;
  /** The panel tab's key: the draft's and the leave hold's key (KD-1, KD-2). */
  draftKey: string;
  onClose: () => void;
}) {
  const t = useTranslations('agents.documents');
  const { editDrafts, leaveGuard, announcer } = useShellServices();
  const document = useThreadDocument(threadId, documentId);
  const draft = useStore(editDrafts, (state) => state.drafts[draftKey]);
  const [answered, setAnswered] = useState<Answered | null>(null);
  const [view, setView] = useState<TabView>({ name: 'document' });
  // «Changes · Text» of the view «Version» holds while the tab is open (version-history.md, «Документ»).
  const [versionMode, setVersionMode] = useState<VersionMode>('changes');
  const shown =
    answered !== null && answered.over === document.data
      ? answered.document
      : document.data;
  const editRef = useRef<HTMLButtonElement>(null);
  const versionsRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const reviewRef = useRef<HTMLButtonElement>(null);
  /**
   * Where focus goes once the view it lands in is drawn (agent-report.md, «Фокус между видами»): `first` is the
   * first button of the action row — «Edit», or «Versions» on a read-only document.
   */
  const focusNext = useRef<'first' | 'versions' | 'review' | 'field' | null>(
    null,
  );
  /** Whether the last read had a proposal; undefined before the first read, which announces nothing. */
  const hadProposal = useRef<boolean | undefined>(undefined);

  // A draft without changes has nothing to keep once the tab body is gone.
  useEffect(
    () => () => editDrafts.dropUnchanged(draftKey),
    [editDrafts, draftKey],
  );
  useEffect(() => {
    const target =
      focusNext.current === 'first'
        ? (editRef.current ?? versionsRef.current)
        : focusNext.current === 'versions'
          ? versionsRef.current
          : focusNext.current === 'review'
            ? reviewRef.current
            : fieldRef.current;
    if (focusNext.current === null || target === null) return;
    focusNext.current = null;
    target.focus();
  });

  // A proposal that arrives while the tab is drawn — that is, selected — is announced (MC-10); the tab's first read
  // is not an arrival.
  const proposal = document.data?.proposal;
  const title = document.data?.title;
  useEffect(() => {
    if (proposal === undefined) return;
    if (hadProposal.current === false && proposal !== null)
      announcer.getState().announce('announce.proposalArrived', {
        agent: proposal.writer,
        title: title ?? '',
      });
    hadProposal.current = proposal !== null;
  }, [proposal, title, announcer]);

  /** A decision's or a restore's answer: the view «Document» with it, focus on the first button, the next read. */
  const showAnswer = (answer: Document): void => {
    focusNext.current = 'first';
    setAnswered({ over: document.data, document: answer });
    setView({ name: 'document' });
    document.reload();
  };

  const startEdit = (data: Document): void => {
    focusNext.current = 'field';
    editDrafts.start(draftKey, {
      text: data.text,
      version: data.version,
      title: data.title,
    });
  };
  // «Cancel»: without changes at once, with changes after «Leave without saving» (DE-03).
  // «Leave without saving» drops the draft before the answer arrives here, so the focus target is set first; after
  // «Stay» it waits for the next return to the view «Document».
  const cancelEdit = async (): Promise<void> => {
    focusNext.current = 'first';
    if (await leaveGuard.confirmLeave(draftKey)) editDrafts.remove(draftKey);
  };

  return (
    <TabState
      resource={{ ...document, data: shown }}
      gone="document"
      onClose={onClose}
    >
      {(data) =>
        draft === undefined && view.name === 'proposal' ? (
          <ProposalView
            threadId={threadId}
            document={data}
            onBack={() => {
              focusNext.current = 'review';
              setView({ name: 'document' });
            }}
            onDecided={(answer, decision) => {
              showAnswer(answer);
              announcer
                .getState()
                .announce(
                  decision === 'accept'
                    ? 'announce.changesAccepted'
                    : 'announce.changesRejected',
                );
            }}
            onRead={(fresh) =>
              setAnswered({ over: document.data, document: fresh })
            }
            onConflict={document.reload}
          />
        ) : draft === undefined &&
          view.name !== 'document' &&
          view.name !== 'proposal' ? (
          <DocumentHistory
            threadId={threadId}
            document={data}
            view={view}
            onView={setView}
            versionMode={versionMode}
            onVersionMode={setVersionMode}
            onBack={() => {
              focusNext.current = 'versions';
              setView({ name: 'document' });
            }}
            onReverted={(answer, at) => {
              showAnswer(answer);
              announcer.getState().announce('announce.versionRestored', { at });
            }}
            renderText={(text) => <DocumentMarkdown text={text} />}
          />
        ) : draft === undefined ? (
          <article aria-label={data.title} className="flex flex-col gap-1">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="min-w-0 flex-1 text-heading font-semibold">
                {data.title}
              </h2>
              {writingDirectly(data) && <Writing />}
            </div>
            <p className="text-muted-foreground text-caption font-medium">
              {data.description}
            </p>
            <div className="flex items-center gap-1 py-2">
              {!data.readOnly && (
                <Button
                  ref={editRef}
                  variant="ghost"
                  size="sm"
                  onClick={() => startEdit(data)}
                >
                  <Pencil aria-hidden className="size-3.5" />
                  {t('edit')}
                </Button>
              )}
              <Button
                ref={versionsRef}
                variant="ghost"
                size="sm"
                onClick={() => setView({ name: 'versions', from: null })}
              >
                <History aria-hidden className="size-3.5" />
                {t('versions.open')}
              </Button>
              <CopyAction text={data.text} />
            </div>
            {data.readOnly && <ReadOnlyLine />}
            <ProposalBlock
              document={data}
              reviewRef={reviewRef}
              onReview={() => setView({ name: 'proposal' })}
            />
            <div className="mt-2">
              <DocumentMarkdown text={data.text} />
            </div>
          </article>
        ) : (
          <article
            aria-label={data.title}
            className="flex flex-1 flex-col gap-3"
          >
            <h2 className="text-heading font-semibold">{data.title}</h2>
            <DocumentEditor
              threadId={threadId}
              document={data}
              draftKey={draftKey}
              draft={draft}
              fieldRef={fieldRef}
              preview={<DocumentMarkdown text={draft.text} />}
              onSaved={(answer) => {
                focusNext.current = 'first';
                setAnswered({ over: document.data, document: answer });
                document.reload();
                announcer.getState().announce('announce.saved');
              }}
              onConflict={document.reload}
              onCancel={() => void cancelEdit()}
            />
          </article>
        )
      }
    </TabState>
  );
}

/** MC-9 under the action row of a document the user does not write into (agent-report.md, States). */
function ReadOnlyLine() {
  const t = useTranslations('agents.documents');
  return (
    <p className="text-muted-foreground flex items-center gap-1 text-caption">
      <PencilOff aria-hidden className="size-3.5 shrink-0" />
      {t('readOnly')}
    </p>
  );
}

/** "Copy" of the action row: copies the saved text (agent-report.md, part 11). */
function CopyAction({ text }: { text: string }) {
  const { announcer } = useShellServices();
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  const t = useTranslations('chat');
  useEffect(() => {
    if (isCopied) announcer.getState().announce('announce.copied');
  }, [isCopied, announcer]);
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => void copyToClipboard(text)}
    >
      <CopyIcon aria-hidden className="size-3.5" />
      {t('copy')}
    </Button>
  );
}
