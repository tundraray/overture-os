'use client';

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FC,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useAuiState, type AssistantState } from '@assistant-ui/react';
import { ChipRecordSchema, type ForkRequest } from '@overture-os/contracts';
import { LoaderCircle, PencilIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { messageTextOf } from '@/features/shell/workspace/to-main-chat';
import { useOpenBranch } from '@/features/shell/workspace/use-open-branch';
import { useMessageFiles } from '@/features/chat/conversation-file';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import type { FeedState } from '@/features/chat/feed/feed-store';
import {
  canFork,
  feedSeqOf,
  isComposerMessage,
  selectThreadId,
} from '@/features/chat/feed/to-feed';
import {
  FieldPill,
  mentionKey,
  useMessageMentions,
} from '@/features/chat/thread/mention-pill';

/**
 * "Edit" (improvements UXRD IM-13, design-web.md KD-2, Flow 2): the field in place of an employee's own message
 * that forks the conversation with the corrected text and enters the branch. The conversation itself does not change.
 */

type EditState = {
  /** `seq` of the message being edited in this conversation; null — none. One field at a time. */
  editingSeq: number | null;
  /** The message whose "Edit" takes focus back after "Cancel" or Esc. */
  restoreFocusSeq: number | null;
  open: (seq: number) => void;
  close: (restoreFocus: boolean) => void;
  focusRestored: () => void;
};

const EditContext = createContext<EditState | null>(null);

const threadIdOf = (state: FeedState): string | null =>
  selectThreadId(state.view);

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

/** The message's history number when it is the employee's own, sent from the composer; null for any other. */
const editableSeqOf = (s: AssistantState): number | null => {
  const custom = s.message.metadata.custom;
  // A test run's description was not written in the composer either (IM-13).
  if (!isComposerMessage(custom) || custom['testRun'] === true) return null;
  return feedSeqOf(s.message.id);
};

const recordIdOf = (s: AssistantState): string | null => {
  const record = ChipRecordSchema.safeParse(
    s.message.metadata.custom['record'],
  );
  return record.success ? record.data.id : null;
};

/** "Edit" in the action bar of an employee's own message while the conversation can be forked (AC-14.2). */
export const EditMessageButton: FC = () => {
  const t = useTranslations('chat.edit');
  const { open, restoreFocusSeq, focusRestored } = useEditState();
  const seq = useAuiState(editableSeqOf);
  const forkable = useFeedSelector((state) => canFork(state.view), false);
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
};

/** The message's bubble, or the edit field in its place while this message is edited. */
export const EditableUserMessage: FC<{ children: ReactNode }> = ({
  children,
}) => {
  const { editingSeq } = useEditState();
  const seq = useAuiState(editableSeqOf);
  if (seq === null || seq !== editingSeq) return children;
  return <MessageEditField seq={seq} />;
};

const MessageEditField: FC<{ seq: number }> = ({ seq }) => {
  const t = useTranslations('chat.edit');
  const { close } = useEditState();
  const initialText = useAuiState(messageTextOf);
  const recordId = useAuiState(recordIdOf);
  // A message with files may be edited to an empty text (conversation-files CF-11).
  const hasFiles = useMessageFiles().length > 0;
  const threadId = useFeedSelector(threadIdOf, null);
  const openBranch = useOpenBranch();
  const [text, setText] = useState(initialText);
  // composer-context AC-07.5, MN-02: the original's pills; one is removed with «✕», none is added here.
  const original = useMessageMentions();
  const [pills, setPills] = useState(original);
  const [sending, setSending] = useState(false);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const hintId = useId();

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
    if (empty || sending || threadId === null) return;
    setSending(true);
    const edit: NonNullable<ForkRequest['edit']> = {
      seq,
      text: trimmed,
      ...(recordId !== null && { recordId }),
      // Only a non-empty list goes: an edit without mentions carries none (composer-context DC-4).
      ...(pills.length > 0 && { mentions: pills.map((pill) => pill.ref) }),
    };
    const opened = await openBranch(threadId, { edit });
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
      // `pt-1`: the message root paints nothing outside its box (`content-visibility`), the focus ring needs the room.
      // In the bubble's place: as wide as a bubble may be, the whole column on a narrow screen.
      className="flex w-full max-w-[70%] min-w-0 flex-col gap-2 pt-1 max-md:max-w-full"
    >
      {pills.length > 0 && (
        <div className="flex flex-wrap gap-2">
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
        aria-describedby={hintId}
        value={text}
        disabled={sending}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        className="rounded-xl px-4 py-2.5 leading-relaxed"
      />
      <p id={hintId} className="text-muted-foreground text-xs leading-4">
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
};
