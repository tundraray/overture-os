'use client';

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, LoaderCircle, PencilOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import type { Document } from '@overture-os/contracts';
import { useReloadOnChange } from '@/components/session-task-list';
import { TabReloadError } from '@/components/tab-state';
import { Button } from '@/components/ui/button';
import type { BlockEditor } from '@/features/chat/block-editor/block-editor';
import { BlockEditorView } from '@/features/chat/block-editor/block-editor-view';
import { BlockFieldRoom } from '@/features/chat/block-editor/block-field-room';
import { BLOCK_KIND_NAMES } from '@/features/chat/block-editor/block-kinds';
import { TouchToolbar } from '@/features/chat/block-editor/touch-toolbar';
import {
  isEditable,
  isReadOnly,
  takesComments,
} from '@/features/chat/cards/document-access';
import {
  DocumentEditor,
  type LostAccess,
} from '@/features/chat/cards/document-editor';
import {
  ProposalBlock,
  ProposalView,
} from '@/features/chat/cards/document-proposal';
import {
  DocumentHistory,
  type HistoryView,
  type VersionMode,
} from '@/features/chat/cards/document-versions';
import {
  CommentedText,
  type TextComments,
} from '@/features/chat/comments/commented-text';
import { CommentsList } from '@/features/chat/comments/comments-list';
import { useComments } from '@/features/chat/comments/use-comments';
import { DocumentMarkdown } from '@/features/chat/content/document-markdown';
import type { EditableDocument } from '@/features/chat/threads-api-client';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { useResource, type Resource } from '@/hooks/use-resource';
import { isNotFound } from '@/lib/admin-errors';
import { logger } from '@/lib/logger';
import { spacePath } from '@/lib/shell-route';
import type { EditDraft } from '@/lib/shell/edit-drafts';
import { isHeld } from '@/lib/shell/leave-guard';
import { useShellServices } from '@/lib/shell/shell-services';

/** From this width of the document the comments stand in a column beside the text. */
const COLUMN_FROM_PX = 880;

/** A save's or a restore's answer, shown over the read it answered until the next read replaces it. */
type Answered = { over: Document | undefined; document: Document };

/** What stands in place of the text; the edit lives in the drafts store and outlives a change of the view. */
type View =
  | { name: 'document' }
  | { name: 'proposal' }
  | { name: 'comments' }
  | HistoryView;

/** A button of the head, «Review changes» or the text. */
type FocusTarget = 'return' | 'comments' | 'review' | 'text';

export type DocumentView = {
  /** The document as shown: the last read or the answer to a change made since. */
  resource: Resource<Document>;
  /** The document can no longer be changed and only the unsaved edit is left of it: nothing else is offered. */
  lost: boolean;
  /** False while the versions, the proposal or the comments stand in place of the text. */
  onText: boolean;
  /** The control focus comes back to from the versions and after a decision. */
  returnRef: RefObject<HTMLButtonElement | null>;
  openVersions: () => void;
  /** Leaves for Space and drops the edit without a question. */
  leave: () => void;
  /** What the button of the comments shows; null while they stand beside the text, and for a viewer without comments. */
  comments: { count: number; open: () => void } | null;
  /** The button of the comments. */
  commentsRef: RefObject<HTMLButtonElement | null>;
  content: ReactNode;
};

/** Whether an element is wide enough for the text and the column of comments; the element is measured once drawn. */
function useWide(): [boolean, (element: HTMLElement | null) => () => void] {
  const [wide, setWide] = useState(false);
  const [attach] = useState(() => (element: HTMLElement | null) => {
    const observer = new ResizeObserver(([entry]) =>
      setWide(entry.contentRect.width >= COLUMN_FROM_PX),
    );
    if (element !== null) observer.observe(element);
    return () => observer.disconnect();
  });
  return [wide, attach];
}

/**
 * One document on the page or in the panel's tab: the text, ready to edit or to comment where the viewer may, the
 * versions or the proposal in its place, and the comments beside it or, in a narrow place, in place of it too. The
 * reading view stands in until the editor's code is here, and for good where nothing can be changed or commented. Only
 * the owner's document is read again on its conversation's changes.
 */
export function useDocumentView({
  documentId,
  draftKey,
}: {
  documentId: number;
  /** The key of the draft and of the leave hold. */
  draftKey: string;
}): DocumentView {
  const t = useTranslations('agents.documents');
  const router = useRouter();
  const { apiClient, editDrafts, leaveGuard, announcer } = useShellServices();
  const read = useResource(
    () => apiClient.getDocument(documentId),
    String(documentId),
    'agents',
  );
  const [answered, setAnswered] = useState<Answered | null>(null);
  const [chosenView, setView] = useState<View>({ name: 'document' });
  // «Changes · Text» of a version holds while the document is open.
  const [versionMode, setVersionMode] = useState<VersionMode>('changes');
  const [wide, attach] = useWide();
  const draft = useStore(editDrafts, (state) => state.drafts[draftKey]);
  const current =
    answered !== null && answered.over === read.data
      ? answered.document
      : read.data;
  // The last document the viewer could change: an unsaved edit of it stays on the page when that right is gone.
  const [edited, setEdited] = useState<EditableDocument | null>(null);
  if (current !== undefined && current !== edited && isEditable(current))
    setEdited(current);
  const unsaved = useStore(leaveGuard, (state) => isHeld(state, draftKey));
  const lost: LostAccess | null = !unsaved
    ? null
    : isNotFound(read.error)
      ? 'gone'
      : current !== undefined && !isEditable(current)
        ? 'forbidden'
        : null;
  const data = lost !== null && edited !== null ? edited : current;
  const view: View = lost === null ? chosenView : { name: 'document' };
  const threadId = data?.access === 'owner' ? data.threadId : null;
  // A document that failed to read — deleted included — is read again only by "Try again".
  const liveThreadId = read.status === 'error' ? null : threadId;
  useReloadOnChange(liveThreadId, read.reload);
  const commented = lost === null && data !== undefined && takesComments(data);
  const comments = useComments({
    documentId,
    updatedAt: data?.updatedAt,
    enabled: commented,
    liveThreadId,
    onTextChanged: read.reload,
  });

  const returnRef = useRef<HTMLButtonElement>(null);
  const reviewRef = useRef<HTMLButtonElement>(null);
  const commentsRef = useRef<HTMLButtonElement>(null);
  /** Where focus goes once the view it lands in is drawn. */
  const focusNext = useRef<FocusTarget | null>(null);
  useEffect(() => {
    if (focusNext.current === null) return;
    const target = {
      return: returnRef.current,
      comments: commentsRef.current,
      review: reviewRef.current,
      text: draft?.editor.view,
    }[focusNext.current];
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });
  const toText = (focus: FocusTarget): void => {
    focusNext.current = focus;
    setView({ name: 'document' });
  };

  /** Whether the last read had a proposal; undefined before the first read, which announces nothing. */
  const hadProposal = useRef<boolean | undefined>(undefined);
  const proposal =
    read.data !== undefined && isEditable(read.data)
      ? read.data.proposal
      : undefined;
  const title = read.data?.title;
  useEffect(() => {
    if (proposal === undefined) return;
    if (hadProposal.current === false && proposal !== null)
      announcer.getState().announce('announce.proposalArrived', {
        agent: proposal.writer,
        title: title ?? '',
      });
    hadProposal.current = proposal !== null;
  }, [proposal, title, announcer]);

  const show = (answer: Document): void => {
    setAnswered({ over: read.data, document: answer });
    read.reload();
  };
  /** A decision's or a restore's answer: the text with it. */
  const showAnswer = (answer: Document): void => {
    show(answer);
    toText('return');
  };

  const { start, failed, retry } = useDraftEditor({
    // An editor is put in place of the text of a document the viewer may change.
    document:
      view.name === 'document' &&
      data !== undefined &&
      isEditable(data) &&
      !isReadOnly(data)
        ? data
        : null,
    draftKey,
    onStarted: () => {
      focusNext.current = 'text';
    },
  });
  // The saved text stands at once, and an editor of it takes the place of the cancelled one.
  const cancelEdit = (): void => {
    // «Cancel» goes with its row, and a shelf left without focus takes it back from the text: focus waits here.
    returnRef.current?.focus({ preventScroll: true });
    focusNext.current = 'text';
    editDrafts.cancel(draftKey);
  };
  const leaving = useRef(false);
  useEffect(
    () => () => {
      if (leaving.current) editDrafts.discard(draftKey);
    },
    [editDrafts, draftKey],
  );
  // The edit is dropped only with the page: dropped before the navigation, it would have the leave guard step back in
  // the browser's history, and the address of this document would win over the new one.
  const leave = (): void => {
    leaving.current = true;
    router.push(spacePath());
  };
  const giveUp = (to: 'saved' | 'space'): void => {
    if (to === 'space') {
      leave();
      return;
    }
    editDrafts.discard(draftKey);
    read.reload();
  };

  const listShown = view.name === 'comments' && !wide && commented;
  const textComments: TextComments = {
    comments,
    openList: wide ? null : () => setView({ name: 'comments' }),
  };
  const list = (
    <CommentsList
      comments={comments}
      handTo={threadId}
      onQuote={(id, focus) => {
        comments.setGoTo({ id, focus });
        setView({ name: 'document' });
      }}
      onCancelNew={() => {
        comments.cancelNew();
        toText('text');
      }}
    />
  );

  const textOf = (document: Document): ReactNode => {
    if (isEditable(document) && draft !== undefined)
      return (
        <DocumentEditor
          document={document}
          comments={textComments}
          draftKey={draftKey}
          draft={draft}
          lost={lost}
          onSaved={(answer, focusText) => {
            if (focusText) focusNext.current = 'text';
            show(answer);
            announcer.getState().announce('announce.saved');
          }}
          onRefused={read.reload}
          onTakeCurrent={() => start(document)}
          onCancel={cancelEdit}
          onGiveUp={giveUp}
        />
      );
    if (document.access === 'comment')
      return (
        <CommentOnlyText
          key={document.updatedAt}
          document={document}
          {...textComments}
        />
      );
    if (!isEditable(document) || isReadOnly(document))
      return <DocumentMarkdown text={document.text} />;
    return (
      <>
        {failed && <DocumentError onRetry={retry} />}
        {/* The editor that comes in place of the text has its blocks' field at the side. */}
        <BlockFieldRoom>
          <DocumentMarkdown text={document.text} />
        </BlockFieldRoom>
      </>
    );
  };

  const historyOf = (document: Document): ReactNode => {
    if (!isEditable(document)) return null;
    if (view.name === 'proposal')
      return (
        <ProposalView
          document={document}
          onBack={() => toText('review')}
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
          onRefused={read.reload}
        />
      );
    if (view.name === 'versions' || view.name === 'version')
      return (
        <DocumentHistory
          liveThreadId={liveThreadId}
          document={document}
          view={view}
          onView={setView}
          versionMode={versionMode}
          onVersionMode={setVersionMode}
          onBack={() => toText('return')}
          onReverted={(answer, at) => {
            showAnswer(answer);
            announcer.getState().announce('announce.versionRestored', { at });
          }}
          onRefused={read.reload}
          renderText={(text) => <DocumentMarkdown text={text} />}
        />
      );
    return null;
  };

  const contentOf = (document: Document): ReactNode => (
    <>
      {read.status === 'ready' && read.error !== undefined && (
        // In sight however far the text is scrolled: a refused save waits for this read.
        <div className="bg-background sticky -top-4 z-20 -mx-4 -mt-4 mb-2 px-4 py-2 group-data-page/document:top-0 group-data-page/document:mt-0">
          <TabReloadError onRetry={read.reload} />
        </div>
      )}
      {historyOf(document) ??
        (listShown ? (
          <div className="flex flex-col gap-2">
            <div>
              <Button
                variant="ghost"
                size="sm"
                className="touch:h-9"
                onClick={() => toText('comments')}
              >
                <ArrowLeft aria-hidden className="size-3.5" />
                {t('comments.back')}
              </Button>
            </div>
            {list}
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 gap-6">
            <div className="flex min-w-0 flex-1 flex-col">
              {isReadOnly(document) && <ReadOnlyLine />}
              {lost === null && isEditable(document) && (
                <ProposalBlock
                  document={document}
                  reviewRef={reviewRef}
                  onReview={() => setView({ name: 'proposal' })}
                />
              )}
              <div className="mt-2 flex min-w-0 flex-1 flex-col">
                {textOf(document)}
              </div>
            </div>
            {wide && commented && (
              <aside
                aria-label={t('comments.title')}
                className="sticky top-0 max-h-[calc(100dvh-6rem)] w-70 shrink-0 self-start overflow-y-auto"
              >
                {list}
              </aside>
            )}
          </div>
        ))}
    </>
  );

  return {
    resource:
      lost === null
        ? { ...read, data }
        : { ...read, status: 'ready', data, error: undefined },
    lost: lost !== null,
    onText: view.name === 'document' || (view.name === 'comments' && wide),
    returnRef,
    openVersions: () => setView({ name: 'versions', from: null }),
    leave,
    comments:
      commented && !wide
        ? {
            count: comments.openCount,
            open: () => setView({ name: 'comments' }),
          }
        : null,
    commentsRef,
    content: data !== undefined && (
      <div ref={attach} className="flex min-w-0 flex-1 flex-col">
        {contentOf(data)}
      </div>
    ),
  };
}

/** What the log says of an editor that did not come. */
const logNotLoaded = (documentId: number, error: unknown): void =>
  logger.error('document editor: not loaded', {
    documentId,
    reason: error instanceof Error ? error.name : typeof error,
  });

/** An editor of a text, off the page; the editor's code comes with the first one. */
function useCreateEditor(): (
  markdown: string,
  editable: boolean,
) => Promise<BlockEditor> {
  const t = useTranslations('agents.documents');
  const { announcer } = useShellServices();
  return async (markdown, editable) => {
    const { createBlockEditor } =
      await import('@/features/chat/block-editor/block-editor');
    return createBlockEditor({
      markdown,
      editable,
      texts: {
        label: t('editor.fieldName'),
        description: t('editor.description'),
        hint: editable ? t('editor.hint') : '',
        commented: t('comments.marked'),
      },
      onPictureLeftOut: () => void toast(t('editor.picturesLeftOut')),
      onBlockChange: (change) => {
        const { announce } = announcer.getState();
        if (change.type === 'deleted')
          announce('agents.documents.editor.blocks.deleted');
        else
          announce('agents.documents.editor.blocks.moved', {
            kind: { message: BLOCK_KIND_NAMES[change.kind] },
            at: change.at,
            total: change.total,
          });
      },
    });
  };
}

/** Keeps an editor of the document's text in the drafts while the document is shown for editing. */
function useDraftEditor({
  document,
  draftKey,
  onStarted,
}: {
  /** The document to edit; null while nothing is edited here. */
  document: EditableDocument | null;
  draftKey: string;
  /** An editor asked for by the user stands in place. */
  onStarted: () => void;
}) {
  const { editDrafts } = useShellServices();
  const createEditor = useCreateEditor();
  const hasDraft = useStore(
    editDrafts,
    (state) => state.drafts[draftKey] !== undefined,
  );
  const [failed, setFailed] = useState(false);
  /** An editor is on its way: one is enough. */
  const starting = useRef(false);
  /** Whether the document is on the page: an editor that arrives later has nobody to show it. */
  const onPage = useRef(false);
  useEffect(() => {
    onPage.current = true;
    const hide = editDrafts.show(draftKey);
    return () => {
      onPage.current = false;
      hide();
    };
  }, [editDrafts, draftKey]);

  /**
   * Puts an editor of the saved text in place. Resolves to whether an editor stands there: a cancelled edit brought back
   * meanwhile keeps the place.
   */
  const put = async (from: EditableDocument): Promise<boolean> => {
    if (starting.current) return false;
    starting.current = true;
    const draftOnPage = (): EditDraft | undefined =>
      editDrafts.getState().drafts[draftKey];
    const replaced = draftOnPage()?.editor;
    try {
      const editor = await createEditor(from.text, true);
      if (!onPage.current) {
        editor.destroy();
        return false;
      }
      const current = draftOnPage();
      if (current !== undefined && current.editor !== replaced) {
        editor.destroy();
        return true;
      }
      editDrafts.start(draftKey, {
        editor,
        baseVersion: from.version,
        title: from.title,
      });
      return true;
    } catch (error) {
      logNotLoaded(from.id, error);
      return false;
    } finally {
      starting.current = false;
    }
  };
  const toEdit = hasDraft || failed ? null : document;
  const open = useEffectEvent(async (from: EditableDocument): Promise<void> => {
    if (starting.current) return;
    const started = await put(from);
    if (!started && onPage.current) setFailed(true);
  });
  useEffect(() => {
    if (toEdit !== null) void open(toEdit);
  }, [toEdit]);
  return {
    /** Starts anew from the document's text, with focus in it. */
    start: async (from: EditableDocument): Promise<boolean> => {
      const started = await put(from);
      if (started) onStarted();
      return started;
    },
    failed,
    retry: () => setFailed(false),
  };
}

/** The text of a viewer who comments and does not change it: the same view of it, whose phrases can be selected. */
function CommentOnlyText({
  document: { id, text, updatedAt },
  ...comments
}: TextComments & { document: Document }) {
  const [editor, setEditor] = useState<BlockEditor | null>(null);
  const create = useEffectEvent(useCreateEditor());
  useEffect(() => {
    let created: BlockEditor | null = null;
    let left = false;
    create(text, false).then(
      (next) => {
        if (left) next.destroy();
        else {
          created = next;
          setEditor(next);
        }
      },
      (error: unknown) => logNotLoaded(id, error),
    );
    return () => {
      left = true;
      created?.destroy();
    };
  }, [id, text]);
  if (editor === null) return <DocumentMarkdown text={text} />;
  return (
    <CommentedText
      {...comments}
      editor={editor}
      textVersion={updatedAt}
      blocked={null}
    >
      <BlockEditorView editor={editor} />
      <div className="sticky -bottom-4 -mx-4 mt-auto -mb-4 group-data-page/document:bottom-0 group-data-page/document:-mb-8">
        <TouchToolbar editor={editor} />
      </div>
    </CommentedText>
  );
}

/** The document or its editor did not come. */
export function DocumentError({ onRetry }: { onRetry: () => void }) {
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

/** Under the head of a document whose conversation takes no changes. */
function ReadOnlyLine() {
  const t = useTranslations('agents.documents');
  return (
    <p className="text-muted-foreground flex items-center gap-1 text-caption">
      <PencilOff aria-hidden className="size-3.5 shrink-0" />
      {t('readOnly')}
    </p>
  );
}

/** «Writing» beside a document the run is still writing; not announced. */
export function Writing() {
  const t = useTranslations('agents.documents');
  return (
    <span className="text-muted-foreground flex shrink-0 items-center gap-1 text-caption">
      <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
      {t('writing')}
    </span>
  );
}

/** Copies the saved text of a document and says so to a screen reader. */
export function useCopyText(): (text: string) => void {
  const { announcer } = useShellServices();
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  useEffect(() => {
    if (isCopied) announcer.getState().announce('announce.copied');
  }, [isCopied, announcer]);
  return (text) => void copyToClipboard(text);
}
