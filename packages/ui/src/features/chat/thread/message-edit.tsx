'use client';

import { useAuiState, type AssistantState } from '@assistant-ui/react';
import { LoaderCircle, PencilIcon } from 'lucide-react';
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslations } from 'use-intl';

import {
  canFork,
  feedSeqOf,
  isComposerMessage,
  screenOf,
  selectThreadId,
  type FeedState,
} from '@overture-os/client';
import { toToolChoice, type ForkRequest } from '@overture-os/contracts';

import { FILE_LINE_CLASS } from '../../../attachment-row';
import { Button } from '../../../button';
import { useShellServices } from '../../../lib/shell/shell-services';
import { FieldPill, mentionKey } from '../../../mention-pill';
import { Textarea } from '../../../textarea';
import { TooltipIconButton } from '../../../tooltip-icon-button';
import { useMessageFiles } from '../conversation-file';
import { useFeedSelector } from '../feed/feed-context';

import { useMessageMentions } from './mention-pill';
import { useMessageTools } from './message-tools';
import {
  isSent,
  MaterialPill,
  useMaterialNote,
  useOpenMaterial,
} from './open-material';
import { messageTextOf } from './to-main-chat';
import { useOpenBranch } from './use-open-branch';

type EditState = {
  /** `seq` of the message being edited in this conversation; null — none. One field at a time. */
  editingSeq: number | null;
  /** The message whose "Edit" takes focus back after "Cancel" or Esc. */
  restoreFocusSeq: number | null;
  open: (seq: number) => void;
  close: (restoreFocus: boolean) => void;
  focusRestored: () => void;
};

const threadIdOf = (state: FeedState) => selectThreadId(state.view);
const editableSeqOf = (s: AssistantState) =>
  isComposerMessage(s.message.metadata.custom) ? feedSeqOf(s.message.id) : null;

const EditContext = createContext<EditState | null>(null);

/** Holds which message of the open conversation is edited; another conversation starts with none. */
export function MessageEditProvider({ children }: { children: ReactNode }) {
  const threadId = useFeedSelector(threadIdOf, null);
  const [editing, setEditing] = useState<{
    threadId: string | null;
    seq: number | null;
    restoreFocusSeq: number | null;
  }>({ threadId, seq: null, restoreFocusSeq: null });
  // The shell keeps one Thread for every conversation: a switch drops the field of the previous one.
  if (editing.threadId !== threadId)
    setEditing({ threadId, seq: null, restoreFocusSeq: null });

  const state: EditState = {
    editingSeq: editing.seq,
    restoreFocusSeq: editing.restoreFocusSeq,
    open: (seq) => setEditing({ threadId, seq, restoreFocusSeq: null }),
    close: (restoreFocus) =>
      setEditing((current) => ({
        threadId,
        seq: null,
        restoreFocusSeq: restoreFocus ? current.seq : null,
      })),
    focusRestored: () =>
      setEditing((current) => ({ ...current, restoreFocusSeq: null })),
  };
  return <EditContext.Provider value={state}>{children}</EditContext.Provider>;
}

function useEditState(): EditState {
  const state = useContext(EditContext);
  if (state === null)
    throw new Error('MessageEdit used outside MessageEditProvider');
  return state;
}

/** "Edit" in the action bar of a user's own message while the conversation can be forked (AC-14.2). */
export function EditMessageButton() {
  const seq = useAuiState(editableSeqOf);
  const forkable = useFeedSelector((state) => canFork(state.view), false);
  const t = useTranslations('chat.edit');
  const { open, restoreFocusSeq, focusRestored } = useEditState();
  const ref = useRef<HTMLButtonElement>(null);
  const shown = seq !== null && forkable;

  useEffect(() => {
    if (!shown || restoreFocusSeq !== seq) return;
    ref.current?.focus();
    focusRestored();
  }, [shown, seq, restoreFocusSeq, focusRestored]);

  if (!shown) return null;
  return (
    <TooltipIconButton
      ref={ref}
      tooltip={t('action')}
      onClick={() => open(seq)}
    >
      <PencilIcon />
    </TooltipIconButton>
  );
}

/** The message's bubble, or the edit field in its place while this message is edited. */
export function EditableUserMessage({ children }: { children: ReactNode }) {
  const seq = useAuiState(editableSeqOf);
  const threadId = useFeedSelector(threadIdOf, null);
  const { editingSeq } = useEditState();
  if (seq === null || seq !== editingSeq) return children;
  return threadId === null ? null : (
    <MessageEditField threadId={threadId} seq={seq} />
  );
}

function MessageEditField({
  threadId,
  seq,
}: {
  threadId: string;
  seq: number;
}) {
  const initialText = useAuiState(messageTextOf);
  const tools = useMessageTools();
  const hasFiles = useMessageFiles().length > 0;
  const mentions = useMessageMentions();
  const openBranch = useOpenBranch();
  const t = useTranslations('chat.edit');
  const tErrors = useTranslations('errors');
  const { panel } = useShellServices();
  const material = useOpenMaterial(threadId);
  const materialNote = useMaterialNote(material);
  const { close } = useEditState();
  const [text, setText] = useState(initialText);
  // composer-context AC-07.5, MN-02: the original's pills; one is removed with «✕», none is added here.
  // A closed one names nothing, so it is not among them.
  const [pills, setPills] = useState(() =>
    mentions.flatMap(({ ref, title }) =>
      ref.id === null ? [] : [{ ref, title }],
    ),
  );
  const [sending, setSending] = useState(false);
  const [materialClosed, setMaterialClosed] = useState(false);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const hintId = useId();
  const noteId = useId();
  const refusalId = useId();

  useEffect(() => {
    const field = fieldRef.current;
    if (field === null) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, []);

  const trimmed = text.trim();
  // The branch takes the message's files itself: the edit sends only the text, empty when the message has files.
  const empty = trimmed === '' && !hasFiles;
  const submit = async (): Promise<void> => {
    if (empty || sending) return;
    setSending(true);
    setMaterialClosed(false);
    const screen = screenOf(panel.getState(), threadId);
    const edit: NonNullable<ForkRequest['edit']> = {
      seq,
      text: trimmed,
      ...(tools.length > 0 && { tools: tools.map(toToolChoice) }),
      // Only a non-empty list goes: an edit without mentions carries none (composer-context DC-4).
      ...(pills.length > 0 && { mentions: pills.map((pill) => pill.ref) }),
      ...(screen !== undefined && { screen }),
    };
    const opened = await openBranch(threadId, { edit }, () =>
      setMaterialClosed(true),
    );
    // A refusal keeps the field with its text (IM-13, a refused branch); the branch replaces the screen otherwise.
    setSending(false);
    if (opened) close(false);
    else fieldRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
      return;
    }
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <div
      data-slot="aui_user-message-edit"
      // In the bubble's place: as wide as a bubble may be, the whole column on a narrow screen.
      className="flex w-full max-w-[70%] min-w-0 flex-col gap-2 max-md:max-w-full"
    >
      {(pills.length > 0 || isSent(material)) && (
        <div className="flex flex-wrap gap-2">
          <MaterialPill
            material={material}
            onRemove={() => fieldRef.current?.focus()}
          />
          {pills.map((pill) => (
            <FieldPill
              key={mentionKey(pill.ref)}
              pill={pill}
              onRemove={() => {
                setPills((current) =>
                  current.filter((other) => other !== pill),
                );
                fieldRef.current?.focus();
              }}
            />
          ))}
        </div>
      )}
      <Textarea
        ref={fieldRef}
        aria-label={t('action')}
        aria-describedby={[
          materialClosed && refusalId,
          materialNote !== null && noteId,
          hintId,
        ]
          .filter(Boolean)
          .join(' ')}
        value={text}
        disabled={sending}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        className="text-reading rounded-2xl px-4 py-2.5"
      />
      {materialClosed && (
        <p id={refusalId} role="alert" className={FILE_LINE_CLASS}>
          {tErrors('materialClosed')}
        </p>
      )}
      {materialNote !== null && (
        <p
          id={noteId}
          role="status"
          className="text-muted-foreground text-caption wrap-break-word"
        >
          {materialNote}
        </p>
      )}
      <p id={hintId} className="text-muted-foreground text-caption">
        {t('hint')}
      </p>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={sending}
          onClick={() => close(true)}
        >
          {t('cancel')}
        </Button>
        <Button
          type="button"
          disabled={sending || empty}
          onClick={() => void submit()}
        >
          {sending && <LoaderCircle className="animate-spin" aria-hidden />}
          {t('send')}
        </Button>
      </div>
    </div>
  );
}
