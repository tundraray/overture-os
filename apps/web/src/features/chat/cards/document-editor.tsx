'use client';

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Info, LoaderCircle, Redo2, Undo2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import {
  DOCUMENT_MAX_CHARS,
  ThreadsErrorCodeSchema,
} from '@overture-os/contracts';
import { CAPTION, FormChoice, FormError } from '@/components/admin-form';
import { Counter, textOverflow } from '@/components/instruction-field';
import { diffTextLines } from '@/components/line-diff';
import { TextDiff } from '@/components/text-diff';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { Button } from '@/components/ui/button';
import type { BlockEditor } from '@/features/chat/block-editor/block-editor';
import { BlockEditorView } from '@/features/chat/block-editor/block-editor-view';
import { scrollerOf } from '@/features/chat/block-editor/text-place';
import { TouchToolbar } from '@/features/chat/block-editor/touch-toolbar';
import { isReadOnly } from '@/features/chat/cards/document-access';
import { useVersionAuthor } from '@/features/chat/cards/document-versions';
import {
  CommentedText,
  type TextComments,
} from '@/features/chat/comments/commented-text';
import { DocumentMarkdown } from '@/features/chat/content/document-markdown';
import type { EditableDocument } from '@/features/chat/threads-api-client';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { useSavedShown } from '@/hooks/use-saved-shown';
import { isNotFound } from '@/lib/admin-errors';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import { isSaveShortcut } from '@/lib/keyboard-shortcuts';
import { logger } from '@/lib/logger';
import type { EditDraft } from '@/lib/shell/edit-drafts';
import { useShellServices } from '@/lib/shell/shell-services';
import { cn } from '@/lib/utils';

const SAVE_EVENT = '[web-feed] document save';

/** What the log says of an error: its message can quote the document. */
const errorKind = (cause: unknown) => ({
  reason: cause instanceof Error ? cause.name : typeof cause,
  code: cause instanceof Error && 'code' in cause ? cause.code : null,
});

/** Why an edit can no longer be saved: the right to change the document, or the document itself, is gone. */
export type LostAccess = 'forbidden' | 'gone';

/** The row counts the characters left once fewer than this many are. */
const LEFT_SHOWN_BELOW = 5_000;
/** The estimate is not exact, so the text is measured from further off. */
const LEFT_MEASURED_BELOW = 10_000;
const MEASURE_PAUSE_MS = 500;
/** The height of a button in the rows of the document on a narrow screen. */
export const ROW_BUTTON = 'max-md:h-9 touch:h-9';
/** How far the caret stays from the edges of what is seen of the text, in px. */
const CARET_ROOM = { top: 5, right: 5, bottom: 8, left: 5 };
/** A press that focuses the text tells the editor the caret's new place within this time. */
const CARET_SETTLES_MS = 50;

/**
 * The text of a document the user may edit: the draft's live editor and, once something is changed, the save row stuck
 * to the bottom, with the line or the choice above it when the saved text changed under the edit. A newer saved text
 * goes into the editor only while nothing is changed.
 */
export function DocumentEditor({
  document,
  comments,
  draftKey,
  draft,
  lost: lostOnRead,
  onSaved,
  onRefused,
  onTakeCurrent,
  onCancel,
  onGiveUp,
}: {
  /** The document as last read. */
  document: EditableDocument;
  comments: TextComments;
  draftKey: string;
  draft: EditDraft;
  /** What the last read says the viewer has lost. */
  lost: LostAccess | null;
  /** The save's answer; the draft already stands for it. `focusText`: focus was here, so it goes back to the text. */
  onSaved: (answer: EditableDocument, focusText: boolean) => void;
  /** The saved text, the viewer's right or the document is not what it was; the document is read again. */
  onRefused: () => void;
  /** Starts the edit anew from the current saved text; resolves to whether it did. */
  onTakeCurrent: () => Promise<boolean>;
  onCancel: () => void;
  /** The edit can no longer be saved and is dropped: the document is shown as it is now, or left for Space. */
  onGiveUp: (to: 'saved' | 'space') => void;
}) {
  const t = useTranslations('agents.documents');
  const tEditor = useTranslations('agents.documents.editor');
  const format = useFormatter();
  const authorOf = useVersionAuthor();
  const { apiClient, editDrafts } = useShellServices();
  const { editor, saving, baseVersion } = draft;
  const changed = useStore(editor.state, (state) => state.changed);
  /** The version the edit started from when «Save» asked which text stays; another start has nothing to choose yet. */
  const [choosingFrom, setChoosingFrom] = useState<number | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const savedShown = useSavedShown(justSaved);
  const [error, setError] = useState<ReactNode>(null);
  /** What the refused save says the viewer has lost. */
  const [lostOnSave, setLostOnSave] = useState<LostAccess | null>(null);
  const lost = lostOnRead ?? lostOnSave;
  /** The edit's text while it is compared with the saved one; the editor is off the page then. */
  const [compared, setCompared] = useState<string | null>(null);
  const compareRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const [wasSaving, setWasSaving] = useState(saving);

  // The save's outcome is read from the draft: a tab body that is gone can have started it.
  if (saving !== wasSaving) {
    setWasSaving(saving);
    if (!saving && !changed) {
      setCompared(null);
      setJustSaved(true);
    }
  }
  // The next edit starts without the last one's outcome.
  if (changed && justSaved) setJustSaved(false);
  if (!changed && error !== null) setError(null);

  const changedUnder =
    changed && document.version > baseVersion
      ? {
          who: authorOf(document),
          at: format.dateTime(new Date(document.updatedAt), 'dayTime'),
        }
      : null;
  const choosing = choosingFrom === baseVersion;
  const comparison = useMemo(
    () =>
      compared === null ? undefined : diffTextLines(document.text, compared),
    [document.text, compared],
  );

  // Also when undo brings the saved text back under a newer version.
  useEffect(() => {
    if (!changed) editDrafts.refresh(draftKey, document);
  }, [changed, editDrafts, draftKey, document]);
  useCaretAboveRows(editor, rowsRef);

  /** The edit as Markdown; null when it could not be written. */
  function readMarkdown(): string | null {
    try {
      return editor.markdown();
    } catch (cause) {
      logger.error('document editor: Markdown not assembled', {
        documentId: document.id,
        ...errorKind(cause),
      });
      return null;
    }
  }

  /** The edit as Markdown to save or compare; a failure is told to the user. */
  function assemble(): string | null {
    const text = readMarkdown();
    if (text === null) setError(t('saveFailed'));
    return text;
  }

  /** The edit as Markdown within the limit; null otherwise, with the error shown and the caret back in the text. */
  function textToSave(): string | null {
    const text = assemble();
    if (text === null) return null;
    const over = textOverflow(text, DOCUMENT_MAX_CHARS);
    if (over === 0) return text;
    // The text is on the page and the error has taken its focus before the caret goes back.
    flushSync(() => {
      setCompared(null);
      setError(tEditor('cut', { count: over, limit: DOCUMENT_MAX_CHARS }));
    });
    editor.view.focus();
    return null;
  }

  async function put(expectedVersion: number): Promise<void> {
    if (saving) return;
    setError(null);
    const text = textToSave();
    if (text === null) return;
    const fields = {
      documentId: document.id,
      expectedVersion,
      // The log names the save and the length, never the text.
      length: text.length,
    };
    editDrafts.setSaving(draftKey, true);
    try {
      const answer = await apiClient.saveDocument(document.id, {
        text,
        expectedVersion,
      });
      logger.info(SAVE_EVENT, { ...fields, version: answer.version });
      editDrafts.saved(draftKey, { text, version: answer.version });
      const { activeElement, body } = window.document;
      onSaved(
        answer,
        activeElement === body ||
          rootRef.current?.contains(activeElement) === true,
      );
    } catch (cause) {
      if (isApiRequestError(cause))
        logger.warn(`${SAVE_EVENT}: refused`, {
          ...fields,
          ...describeApiError(cause),
        });
      else
        logger.error(`${SAVE_EVENT}: failed`, {
          ...fields,
          ...errorKind(cause),
        });
      if (
        isApiRequestError(cause) &&
        cause.code === ThreadsErrorCodeSchema.enum.DOCUMENT_VERSION_CONFLICT
      ) {
        setChoosingFrom(baseVersion);
        onRefused();
      } else if (
        isApiRequestError(cause) &&
        cause.code === ThreadsErrorCodeSchema.enum.ITEM_FORBIDDEN
      ) {
        setLostOnSave('forbidden');
        onRefused();
      } else if (isNotFound(cause)) {
        setLostOnSave('gone');
        onRefused();
      } else setError(t('saveFailed'));
    } finally {
      editDrafts.setSaving(draftKey, false);
    }
  }

  const save = (): void => {
    if (saving || !changed || lost !== null) return;
    // Changed under the edit: the choice first, no request.
    if (changedUnder !== null) setChoosingFrom(baseVersion);
    else void put(baseVersion);
  };

  const takeCurrent = async (): Promise<void> => {
    if (!(await onTakeCurrent())) {
      setError(t('loadError'));
      return;
    }
    setCompared(null);
    setError(null);
  };

  const onTextKeyDown = (event: KeyboardEvent): void => {
    if (!isSaveShortcut(event)) return;
    event.preventDefault();
    save();
  };

  // Nothing typed is lost when the document turns read-only under an edit.
  if (isReadOnly(document) && !changed)
    return <DocumentMarkdown text={document.text} />;

  return (
    <CommentedText
      {...comments}
      editor={editor}
      textVersion={baseVersion}
      blocked={changed ? t('comments.saveFirst') : null}
    >
      <div ref={rootRef} className="flex min-w-0 flex-1 flex-col gap-3">
        {compared === null ? (
          <div inert={saving || lost !== null} onKeyDown={onTextKeyDown}>
            <BlockEditorView editor={editor} />
          </div>
        ) : (
          // «−» — lines of the current text the edit drops, «+» — the edit's own.
          <TextDiff
            diff={comparison}
            title={tEditor('compareTitle')}
            back={{
              label: tEditor('backToEditing'),
              onBack: () => {
                // The button comes back with the text: it is drawn before focus returns to it.
                flushSync(() => setCompared(null));
                compareRef.current?.focus();
              },
            }}
          />
        )}
        {/* Over the bottom of the tab body, up to its edges; the text above does not move when it appears. */}
        <div
          ref={rowsRef}
          className="sticky -bottom-4 -mx-4 mt-auto -mb-4 group-data-page/document:bottom-0 group-data-page/document:-mb-8"
        >
          {compared === null && <TouchToolbar editor={editor} />}
          <div
            className={cn(
              'flex flex-col gap-2 px-4',
              (changed || savedShown) &&
                'bg-background border-border animate-in fade-in-0 border-t py-2 duration-(--duration-fast)',
            )}
          >
            <div aria-live="polite" className="contents">
              {changedUnder !== null && !choosing && !saving && (
                <p
                  className={cn(
                    CAPTION,
                    'text-muted-foreground flex items-start gap-1.5',
                  )}
                >
                  <Info
                    aria-hidden
                    className="text-info mt-0.5 size-3.5 shrink-0"
                  />
                  {tEditor('changedUnder', changedUnder)}
                </p>
              )}
            </div>
            {choosing && changedUnder !== null && (
              <SaveChoice
                question={tEditor('choice', changedUnder)}
                saving={saving}
                // The current version at the press, so a second change under the open choice is saved over too.
                onKeepMine={() => void put(document.version)}
                onTakeCurrent={() => void takeCurrent()}
                onCompare={
                  compared === null ? () => setCompared(assemble()) : null
                }
                compareRef={compareRef}
              />
            )}
            {error !== null && <FormError>{error}</FormError>}
            {lost !== null ? (
              <AccessLost
                reason={lost}
                assemble={assemble}
                onGiveUp={onGiveUp}
              />
            ) : changed ? (
              <SaveRow
                editor={editor}
                readMarkdown={readMarkdown}
                saving={saving}
                textShown={compared === null}
                onSave={save}
                onCancel={onCancel}
              />
            ) : (
              savedShown && <SavedRow />
            )}
          </div>
        </div>
      </div>
    </CommentedText>
  );
}

/** Keeps the caret in sight above the rows at the bottom: while the user types and when less of the text is left to see. */
function useCaretAboveRows(
  { view }: BlockEditor,
  rows: RefObject<HTMLElement | null>,
): void {
  useLayoutEffect(() => {
    const { current } = rows;
    if (current === null) return;
    const scroller = scrollerOf(current);
    let seen = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      const before = seen;
      const { offsetHeight } = current;
      seen = scroller.clientHeight - offsetHeight;
      const room = {
        ...CARET_ROOM,
        bottom: CARET_ROOM.bottom + offsetHeight,
      };
      view.setProps({ scrollThreshold: room, scrollMargin: room });
      if (seen >= before) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (view.hasFocus()) view.dispatch(view.state.tr.scrollIntoView());
      }, CARET_SETTLES_MS);
    });
    observer.observe(current);
    observer.observe(scroller);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [view, rows]);
}

/** «Save» found the saved text changed under the edit: which text stays. «Show difference» is gone while it is shown. */
function SaveChoice({
  question,
  saving,
  onKeepMine,
  onTakeCurrent,
  onCompare,
  compareRef,
}: {
  question: string;
  saving: boolean;
  onKeepMine: () => void;
  onTakeCurrent: () => void;
  onCompare: (() => void) | null;
  compareRef: RefObject<HTMLButtonElement | null>;
}) {
  const t = useTranslations('agents.documents.editor');
  return (
    <FormChoice question={question}>
      <Button
        type="button"
        size="sm"
        className={ROW_BUTTON}
        disabled={saving}
        onClick={onKeepMine}
      >
        {t('keepMine')}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={ROW_BUTTON}
        disabled={saving}
        onClick={onTakeCurrent}
      >
        {t('takeCurrent')}
      </Button>
      {onCompare !== null && (
        <Button
          ref={compareRef}
          type="button"
          variant="ghost"
          size="sm"
          className={ROW_BUTTON}
          onClick={onCompare}
        >
          {t('showDifference')}
        </Button>
      )}
    </FormChoice>
  );
}

/** The edit can no longer be saved: its text can be copied, then the document is shown as it is or left. */
function AccessLost({
  reason,
  assemble,
  onGiveUp,
}: {
  reason: LostAccess;
  /** The edit as Markdown; null when it could not be written, which the caller tells. */
  assemble: () => string | null;
  onGiveUp: (to: 'saved' | 'space') => void;
}) {
  const t = useTranslations('agents.documents.lost');
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  useEffect(() => {
    if (isCopied) toast(t('copied'));
  }, [isCopied, t]);
  return (
    <FormChoice question={t(reason)}>
      <Button
        type="button"
        size="sm"
        className={ROW_BUTTON}
        onClick={() => {
          const text = assemble();
          if (text !== null) void copyToClipboard(text);
        }}
      >
        {t('copy')}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={ROW_BUTTON}
        onClick={() => onGiveUp(reason === 'forbidden' ? 'saved' : 'space')}
      >
        {t(reason === 'forbidden' ? 'showSaved' : 'toSpace')}
      </Button>
    </FormChoice>
  );
}

/** One height with the buttons and without them. */
const ROW = 'flex min-h-7 items-center justify-between gap-2 max-md:min-h-9';

/** The row for four seconds after a save; the save itself is announced by the tab. */
function SavedRow() {
  const t = useTranslations('common');
  return (
    <p className={cn(CAPTION, ROW, 'text-muted-foreground')}>{t('saved')}</p>
  );
}

/**
 * The characters left to the limit, below zero over it; null while they are far from it. The exact length takes a
 * while, so it is read after a pause in typing and only near the limit.
 */
function useCharactersLeft(
  editor: BlockEditor,
  readMarkdown: () => string | null,
): number | null {
  const [left, setLeft] = useState<number | null>(null);
  const measure = useEffectEvent((): void => {
    const text = readMarkdown();
    setLeft(text === null ? null : DOCUMENT_MAX_CHARS - text.length);
  });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const plan = (): void => {
      clearTimeout(timer);
      const { estimatedLength } = editor.state.getState();
      if (DOCUMENT_MAX_CHARS - estimatedLength < LEFT_MEASURED_BELOW)
        timer = setTimeout(() => measure(), MEASURE_PAUSE_MS);
      else setLeft(null);
    };
    plan();
    const stop = editor.state.subscribe(plan);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [editor]);
  return left !== null && left < LEFT_SHOWN_BELOW ? left : null;
}

/** «Undo» or «Redo» of the row; focus goes to the text, since the row leaves with the last change undone. */
function StepButton({
  label,
  disabled,
  onStep,
  children,
}: {
  label: string;
  disabled: boolean;
  onStep: () => void;
  children: ReactNode;
}) {
  return (
    <TooltipIconButton
      type="button"
      tooltip={label}
      side="top"
      className="size-7 max-md:size-9 touch:size-9"
      disabled={disabled}
      onClick={onStep}
    >
      {children}
    </TooltipIconButton>
  );
}

function SaveRow({
  editor,
  readMarkdown,
  saving,
  textShown,
  onSave,
  onCancel,
}: {
  editor: BlockEditor;
  readMarkdown: () => string | null;
  saving: boolean;
  /** False while the comparison stands in place of the text: there is nothing to see a step in. */
  textShown: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations('agents.documents.editor');
  const tField = useTranslations('common.instructionField');
  const tCommon = useTranslations('common');
  const left = useCharactersLeft(editor, readMarkdown);
  const canUndo = useStore(editor.state, (state) => state.canUndo);
  const canRedo = useStore(editor.state, (state) => state.canRedo);
  const steps = textShown && !saving;
  const step = (go: () => void): void => {
    go();
    editor.view.focus();
  };
  return (
    <div className="@container">
      <div className={cn(ROW, 'flex-wrap')}>
        <div className="flex min-w-0 items-center gap-2">
          {left === null ? (
            <p
              className={cn(
                CAPTION,
                'text-muted-foreground flex min-w-0 items-center gap-1.5',
              )}
            >
              <span
                aria-hidden
                className="bg-muted-foreground size-1.5 shrink-0 rounded-full"
              />
              <span className="sr-only @min-[560px]:not-sr-only">
                {tField('changed')}
              </span>
            </p>
          ) : (
            <div className="min-w-0">
              <Counter left={left} />
            </div>
          )}
          <div className="flex">
            <StepButton
              label={t('undo')}
              disabled={!steps || !canUndo}
              onStep={() => step(editor.undo)}
            >
              <Undo2 aria-hidden />
            </StepButton>
            <StepButton
              label={t('redo')}
              disabled={!steps || !canRedo}
              onStep={() => step(editor.redo)}
            >
              <Redo2 aria-hidden />
            </StepButton>
          </div>
        </div>
        <div className="ml-auto flex gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={ROW_BUTTON}
            disabled={saving}
            onClick={onCancel}
          >
            {t('cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            className={ROW_BUTTON}
            aria-busy={saving || undefined}
            onClick={onSave}
          >
            {saving && <LoaderCircle className="animate-spin" aria-hidden />}
            {saving ? tCommon('saving') : tField('save')}
          </Button>
        </div>
      </div>
    </div>
  );
}
