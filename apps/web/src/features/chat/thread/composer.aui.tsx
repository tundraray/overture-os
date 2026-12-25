'use client';

import {
  FILE_LINE_CLASS,
  type AttachAction,
} from '@/features/chat/thread/composer-file-row';
import { type AgentMention } from '@/features/chat/thread/agent-mention';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { Button } from '@/components/ui/button';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { useTranslations } from 'next-intl';
import { useComposerFocusTarget } from '@/lib/shell/beside-tab';
import { focusShellTarget } from '@/lib/focus';
import {
  type ComposerFile,
  type Pill,
  type SeedTarget,
} from '@/lib/shell/composer-seed';
import type { SendFailure } from '@/lib/shell/shell-status-store';
import { cn } from '@/lib/utils';
import {
  AuiIf,
  ComposerPrimitive,
  useAui,
  useAuiState,
} from '@assistant-ui/react';
import { CornerDownLeftIcon, SquareIcon, X } from 'lucide-react';
import { quotedText } from '@/features/chat/quote';
import { useId, type FC, type FormEvent, type ReactNode } from 'react';
import { COMPOSER_SEND_BUTTON } from './composer-classes';
import {
  NO_FILES,
  lastOwnText,
  useAppendedText,
  useSavedField,
  useSeedText,
  useSendFailure,
} from './composer-field';

export const NO_PILLS: readonly Pill[] = [];

export const Composer: FC<{
  sendBlocked: boolean;
  placeholder: string;
  chip: ReactNode;
  /** The start of the action row: «+» where a chip is supported. */
  actions?: ReactNode;
  /** The start of the row's right group: the model picker, where the user writes (trainer-continue KD-4). */
  picker?: ReactNode;
  /**
   * The `@` and `/` lists (improvements IM-12, chat-scheduling KD-6): where «+» is, in the field's `TriggerPopoverRoot`;
   * elsewhere `@` and `/` are plain characters.
   */
  mention?: AgentMention;
  newThreadFailure?: SendFailure | null;
  /** Backspace in the empty field removes the last pill, else the chip (UXRD KD-2, composer-context MN-02); none without either. */
  onEmptyBackspace?: () => void;
  /** The line under the field that describes it: the action chip's cap note (create-and-test MC-2); none without it. */
  note?: ReactNode;
  /**
   * The quota line (chat-elements EL-05), last under the capsule. It may render nothing, so it does not describe the
   * field: it is announced by itself when it appears.
   */
  quotaLine?: ReactNode;
  /** The composer's tiles (conversation-files KD-1): the seeded composer's. */
  files?: readonly ComposerFile[];
  /** The row of tiles, under the chip and above the text (CF-04). */
  fileRow?: ReactNode;
  /** The refusal and failed-upload lines under the field (CF-05). */
  fileLines?: ReactNode;
  /** «Attach» for a paste without text (CF-02); without it a pasted file adds nothing. */
  onAttach?: AttachAction | null;
  /** The `composerSeed` target the page shows; on a switch the field may still be the previous target's. */
  textTarget?: SeedTarget | undefined;
  /**
   * The target whose field is saved and restored (composer-context KD-1) and takes its template text once; `undefined`
   * while the field shown is not yet that target's own.
   */
  savedTarget?: SeedTarget | undefined;
}> = ({
  sendBlocked,
  placeholder,
  chip,
  actions,
  picker,
  mention,
  newThreadFailure = null,
  onEmptyBackspace,
  note,
  quotaLine,
  files = NO_FILES,
  fileRow = null,
  fileLines = null,
  onAttach = null,
  textTarget,
  savedTarget,
}) => {
  const aui = useAui();
  // The beside conversation's field is its own focus target beside the main one (design-beside.md, KD-5).
  const focusTarget = useComposerFocusTarget();
  const t = useTranslations('chat');
  // Before the seed text: a template text still waiting decides that the saved one is not taken.
  useSavedField(savedTarget);
  useSeedText(savedTarget);
  useAppendedText(savedTarget);
  const trackerTask = useFeedSelector(
    (state) => state.view?.kind === 'thread' && state.view.trackerTask !== null,
    false,
  );
  // RP-01: only a conversation's field — the agent page's field and the edit field keep the arrow as it is.
  const lastOwn = useAuiState((s) =>
    textTarget === undefined
      ? null
      : lastOwnText(s.thread.messages, trackerTask),
  );
  const failure = useSendFailure(newThreadFailure, textTarget, savedTarget);
  const sendFailed = failure !== null;
  const failureId = useId();
  const noteId = useId();
  const describedBy = [sendFailed && failureId, note !== undefined && noteId]
    .filter(Boolean)
    .join(' ');
  // What disables today's library "Send" by the conversation's state; the text itself is checked by `canSend`.
  const threadBlocked = useAuiState(
    (s) =>
      s.thread.isDisabled ||
      (s.thread.isRunning && !s.thread.capabilities.queue),
  );
  const textSendable = useAuiState((s) => s.composer.canSend);
  // conversation-files KD-3: a message may go while its files upload — it waits in the tray; Invariant 3 — not with a
  // failed tile.
  const uploadFailed = files.some((file) => file.status === 'failed');
  const sendDisabled =
    sendBlocked ||
    threadBlocked ||
    uploadFailed ||
    (!textSendable && files.length === 0);

  /**
   * Every submit of this form comes here: Enter and Ctrl/⌘+Shift+Enter (the field calls `form.requestSubmit()`) and the
   * send button alike. assistant-ui's own send runs after this handler only when the submit is not prevented; it carries
   * the field's quote, which the runtime puts first in the text (composer-context KD-3). With tiles the form sends by
   * itself through `thread.append` (conversation-files KD-2): the library's send refuses a message without text, since it
   * counts only its own attachments; the runtime's send takes the tiles. A quote goes with them only above text: alone
   * it is no message (SQ-02) and stays over the field.
   */
  const submit = (event: FormEvent<HTMLFormElement>) => {
    const withFiles = files.length > 0;
    if (sendBlocked || (withFiles && sendDisabled)) {
      event.preventDefault();
      return;
    }
    if (withFiles) {
      event.preventDefault();
      const { text, quote } = aui.composer.getState();
      const sent = quotedText(quote?.text, text);
      aui.composer.setText('');
      if (sent !== null) aui.composer.setQuote(undefined);
      aui.thread.append(sent ?? text);
    }
  };

  const composer = (
    <ComposerPrimitive.Root
      className="relative flex w-full flex-col"
      onSubmit={submit}
    >
      {mention?.lists}
      {/* The capsule (foundations, Conversation): radius 3xl, a 1 px border, its shadow upward onto the feed. The seeded composer takes files (conversation-files KD-2).
          AC-11.1: the field's focus draws the one focus ring (2 px `--ring`, 1 px outside) around the whole box. */}
      <div
        data-slot="aui_composer-shell"
        className="bg-background shadow-lift @container focus-within:border-input has-[textarea:focus-visible]:outline-ring flex w-full cursor-text flex-col rounded-3xl border has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-1"
      >
        {/* The field comes first in the DOM, so Tab goes field → chip → tiles' × → the row (conversation-files,
            Accessibility); `order` keeps the chip and the tiles above it. The field draws no ring of its own: the box
            shows the focus. */}
        <ComposerPrimitive.Input
          placeholder={placeholder}
          className="order-3 caret-primary placeholder:text-subtle-foreground max-h-[50dvh] min-h-9 w-full resize-none bg-transparent px-4 pt-3 pb-1 text-reading outline-none"
          rows={1}
          autoFocus={false}
          enterKeyHint="send"
          aria-label={t('composer.message')}
          aria-describedby={describedBy === '' ? undefined : describedBy}
          name="message"
          addAttachmentOnPaste={false}
          onPaste={
            onAttach === null
              ? undefined
              : (event) => {
                  // CF-02: text in the clipboard wins; only a clipboard without text attaches its files.
                  const { clipboardData } = event;
                  const pasted = Array.from(clipboardData.files);
                  if (
                    clipboardData.getData('text/plain') !== '' ||
                    pasted.length === 0
                  )
                    return;
                  event.preventDefault();
                  onAttach(pasted);
                }
          }
          data-shell-focus={focusTarget}
          {...mention?.fieldProps}
          onKeyDown={(event) => {
            // The keys of an open list reach it after this handler: Enter and Tab choose instead of sending.
            mention?.onKeyDown(event);
            // With a queue the library sends Ctrl/⌘+Shift+Enter past the form (`composer.send` with `steer`), and the
            // form is what takes the chip, pills, files and quote: the combination submits the form like Enter
            // (agent-platform KD-1). A prevented key never reaches the library's own handler.
            if (
              event.key === 'Enter' &&
              event.shiftKey &&
              (event.ctrlKey || event.metaKey)
            ) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
              return;
            }
            const empty = aui.composer.getState().text === '';
            if (
              event.key === 'Backspace' &&
              onEmptyBackspace !== undefined &&
              empty
            )
              onEmptyBackspace();
            // RP-01, AC-09.1: the empty field takes the last own message; the list is closed in an empty field.
            if (event.key === 'ArrowUp' && empty && lastOwn !== null) {
              event.preventDefault();
              aui.composer.setText(lastOwn);
            }
          }}
        />
        <FieldQuote />
        {/* MN-02: the chip, then the pills, in one row that wraps. */}
        {chip !== null && (
          <div className="order-1 flex flex-wrap items-start gap-1.5 px-3 pt-3">
            {chip}
          </div>
        )}
        {fileRow}
        <ComposerAction
          sendDisabled={sendDisabled}
          sendHint={t(
            uploadFailed ? 'composer.files.sendBlocked' : 'composer.send',
          )}
          sendBlockedHint={uploadFailed}
          actions={actions}
          picker={picker}
        />
      </div>
      {fileLines}
      {sendFailed && (
        <p
          id={failureId}
          role="alert"
          data-slot="aui_composer-send-failure"
          className={FILE_LINE_CLASS}
        >
          {failure}
        </p>
      )}
      {note !== undefined && (
        <p
          id={noteId}
          className="text-muted-foreground mt-1 px-2.5 text-caption"
        >
          {note}
        </p>
      )}
      {quotaLine}
    </ComposerPrimitive.Root>
  );
  return mention === undefined ? (
    composer
  ) : (
    <ComposerPrimitive.TriggerPopoverRoot>
      {composer}
    </ComposerPrimitive.TriggerPopoverRoot>
  );
};

/** "Send" stays available while the agent works (FR-16); stopping the agent is "Interrupt". */
const ComposerAction: FC<{
  sendDisabled: boolean;
  /** The send button's tooltip: MC-4 while a tile failed to upload. */
  sendHint: string;
  /** The tooltip explains why the button is unavailable, so it shows on the disabled button too. */
  sendBlockedHint: boolean;
  actions: ReactNode;
  picker: ReactNode;
}> = ({ sendDisabled, sendHint, sendBlockedHint, actions, picker }) => {
  const t = useTranslations('chat');

  return (
    <div className="relative order-4 flex items-center justify-between gap-3 pt-1.5 pr-[13px] pb-2 pl-3.5">
      <div className="flex min-w-8 shrink-0 items-center gap-1">{actions}</div>
      <div className="flex min-w-0 items-center gap-1">
        {picker}
        <ComposerInterrupt />
        {/* The form's own submit button (conversation-files KD-2): the library's "Send" stays disabled without
            text, so a message with only files could not go. */}
        <TooltipIconButton
          tooltip={sendHint}
          side="bottom"
          type="submit"
          variant="default"
          size="icon"
          // Focusable while disabled it carries `aria-disabled`, not `disabled`: it must look unavailable all the same.
          className={cn(COMPOSER_SEND_BUTTON, 'aria-disabled:opacity-50')}
          aria-label={t('composer.send')}
          disabled={sendDisabled}
          // A native disabled button gets no hover: the MC-4 hint of a failed tile must still show.
          focusableWhenDisabled={sendBlockedHint}
        >
          <CornerDownLeftIcon className="size-4" />
        </TooltipIconButton>
      </div>
    </div>
  );
};

/**
 * "Interrupt" next to "Send" while the feed's own agent works or waits for a decision (UXRD KD-2, CV-05, MC-13): the library's cancel, whose
 * `onCancel` interrupts this place's agent (agent-platform KD-1). The text in the field stays, and focus goes back to it.
 */
const ComposerInterrupt: FC = () => {
  const t = useTranslations('agents');
  const field = useComposerFocusTarget();
  return (
    <AuiIf condition={(s) => s.thread.isRunning}>
      <ComposerPrimitive.Cancel
        onClick={() => focusShellTarget(field)}
        render={
          <Button
            size="sm"
            variant="secondary"
            // Below 480 px the composer's full row (turn-context DD §Risks) leaves room for the icon only; the name stays.
            className="max-[30rem]:aspect-square max-[30rem]:px-0"
          />
        }
      >
        <SquareIcon aria-hidden className="size-3.5 fill-current" />
        <span className="max-[30rem]:sr-only">{t('interrupt')}</span>
      </ComposerPrimitive.Cancel>
    </AuiIf>
  );
};

/**
 * The quote over the field (selection-actions.md, «Цитата над полем»; composer-context SQ-02): the capsule's first row,
 * at most three lines, the group «Quote»; «Remove quote» comes right after the field in Tab order and puts focus back in
 * it. Its leaving is not announced: focus is already in the field.
 */
const FieldQuote: FC = () => {
  const t = useTranslations('chat.selection');
  const field = useComposerFocusTarget();
  return (
    <ComposerPrimitive.Quote
      role="group"
      aria-label={t('quoteBlock')}
      data-slot="aui_composer-quote"
      className="order-0 flex items-start gap-2 px-3 pt-3 duration-(--duration-fast) ease-out animate-in fade-in-0 motion-reduce:animate-none"
    >
      <ComposerPrimitive.QuoteText className="text-muted-foreground line-clamp-3 min-w-0 flex-1 border-s-2 ps-3 text-reading whitespace-pre-line" />
      <ComposerPrimitive.QuoteDismiss
        aria-label={t('removeQuote')}
        onClick={() => focusShellTarget(field)}
        className="text-muted-foreground hover:bg-state-hover focus-visible:bg-accent inline-flex size-5 shrink-0 items-center justify-center rounded-sm"
      >
        <X aria-hidden className="size-3.5" />
      </ComposerPrimitive.QuoteDismiss>
    </ComposerPrimitive.Quote>
  );
};
