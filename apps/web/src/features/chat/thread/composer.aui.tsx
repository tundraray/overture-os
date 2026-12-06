'use client';

import {
  FILE_LINE_CLASS,
  type AttachAction,
} from '@/features/chat/thread/composer-file-row';
import { type AgentMention } from '@/features/chat/thread/agent-mention';
import type { TestRunStart } from '@/lib/shell/shell-slots';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { useShellServices } from '@/lib/shell/shell-services';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { useTranslations } from 'next-intl';
import { useComposerFocusTarget } from '@/lib/shell/beside-tab';
import {
  type ComposerFile,
  type Pill,
  type SeedTarget,
} from '@/lib/shell/composer-seed';
import type { SendFailure } from '@/lib/shell/shell-status-store';
import { cn } from '@/lib/utils';
import {
  AuiIf,
  type AssistantState,
  ComposerPrimitive,
  useAui,
  useAuiState,
  useThreadViewport,
} from '@assistant-ui/react';
import {
  CornerDownLeftIcon,
  MicIcon,
  SquareIcon,
  PlayIcon,
} from 'lucide-react';
import { useId, type FC, type FormEvent, type ReactNode } from 'react';
import { COMPOSER_ICON_BUTTON, COMPOSER_SEND_BUTTON } from './composer-classes';
import {
  NO_FILES,
  lastOwnText,
  useSavedField,
  useSeedText,
  useSendFailure,
} from './composer-field';
import { FeedInterrupt } from './feed-tray.aui';

const shouldShowComposerResume = (s: AssistantState) =>
  !!s.thread.canResume && s.composer.type === 'thread' && s.composer.isEmpty;
export const NO_PILLS: readonly Pill[] = [];

export const Composer: FC<{
  sendBlocked: boolean;
  placeholder: string;
  chip: ReactNode;
  /** The start of the action row: «+» where a chip is supported. */
  actions?: ReactNode;
  /** The start of the row's right group: the model picker, where the employee writes (trainer-continue KD-4). */
  picker?: ReactNode;
  /** The `@` list of agents (improvements IM-12): where «+» is; elsewhere `@` is a plain character. */
  mention?: AgentMention;
  newThreadFailure?: SendFailure | null;
  /** Backspace in the empty field removes the last pill, else the chip (UXRD KD-2, composer-context MN-02); none without either. */
  onEmptyBackspace?: () => void;
  /** The action chip stands: the form starts a test run instead of sending a message. */
  testRun?: TestRunStart | null;
  /** The composer's tiles (conversation-files KD-1): the seeded composer's and a test run's. */
  files?: readonly ComposerFile[];
  /** The row of tiles, under the chip and above the text (CF-04). */
  fileRow?: ReactNode;
  /** The refusal and failed-upload lines under the field (CF-05). */
  fileLines?: ReactNode;
  /** «Attach» for a paste without text (CF-02); without it a pasted file adds nothing. */
  onAttach?: AttachAction | null;
  /** The `composerSeed` target whose template text the field takes once. */
  textTarget?: SeedTarget | undefined;
  /**
   * The target whose field is saved and restored (composer-context KD-1); `undefined` while the field shown is not yet
   * that target's own.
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
  testRun = null,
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
  const { Note: TestRunNote } = useShellServices().slots.testRun;
  // Before the seed text: a template text still waiting decides that the saved one is not taken.
  useSavedField(savedTarget);
  useSeedText(textTarget);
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
  const sendFailure = useSendFailure(newThreadFailure, textTarget);
  const scrollToBottom = useThreadViewport((state) => state.scrollToBottom);
  const failure = testRun === null ? sendFailure : testRun.failure;
  const sendFailed = failure !== null;
  const failureId = useId();
  const noteId = useId();
  const describedBy = [sendFailed && failureId, testRun !== null && noteId]
    .filter(Boolean)
    .join(' ');
  // What disables today's library "Send" by the conversation's state; the text itself is checked by `canSend`.
  const threadBlocked = useAuiState(
    (s) =>
      s.thread.isDisabled ||
      (s.thread.isRunning &&
        !s.thread.capabilities.queue &&
        s.thread.voice === undefined),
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
   * Every submit of this form comes here: Enter (ComposerPrimitive.Input calls `form.requestSubmit()`) and the
   * send button alike. assistant-ui's own send runs after this handler only when the submit is not prevented, so
   * with the action chip the field starts a test run and never posts a message (KD-2, Invariant 2). With tiles the
   * form sends by itself through `thread.append` (conversation-files KD-2): the library's send refuses a message
   * without text, since it counts only its own attachments; the runtime's send takes the tiles.
   */
  const submit = (event: FormEvent<HTMLFormElement>) => {
    const withFiles = testRun === null && files.length > 0;
    if ((sendBlocked && testRun === null) || (withFiles && sendDisabled)) {
      event.preventDefault();
      return;
    }
    // The feed has no library run, so nothing brings a person who scrolled up back down: their own send does, and
    // from there the viewport follows the answer again.
    scrollToBottom();
    if (testRun !== null) {
      event.preventDefault();
      testRun.submit(aui.composer.getState().text);
    } else if (withFiles) {
      event.preventDefault();
      const { text } = aui.composer.getState();
      aui.composer.setText('');
      aui.thread.append(text);
    }
  };

  return (
    <ComposerPrimitive.Root
      className="relative flex w-full flex-col"
      onSubmit={submit}
    >
      {mention?.list}
      {/* TH-04: one solid box, radius xl, its shadow upward onto the feed. The seeded composer and a test run's take files (conversation-files KD-2).
          AC-11.1: the field's focus draws the one focus ring (2 px `--ring`, 1 px outside) around the whole box. */}
      <div
        data-slot="aui_composer-shell"
        className="bg-background shadow-lift @container focus-within:border-input has-[textarea:focus-visible]:outline-ring flex w-full cursor-text flex-col rounded-xl border has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-1"
      >
        {/* The field comes first in the DOM, so Tab goes field → chip → tiles' × → the row (conversation-files,
            Accessibility); `order` keeps the chip and the tiles above it. The field draws no ring of its own: the box
            shows the focus. */}
        <ComposerPrimitive.Input
          placeholder={placeholder}
          className="order-3 caret-primary placeholder:text-subtle-foreground max-h-[50dvh] min-h-9 w-full resize-none bg-transparent px-4 pt-3 pb-1 text-sm leading-[1.7] outline-none"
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
          disabled={testRun?.pending}
          {...mention?.fieldProps}
          onKeyDown={(event) => {
            // A key of the open `@` list is not the field's: Enter chooses instead of sending.
            if (mention?.onKeyDown(event) === true) return;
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
          testRun={testRun}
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
      {testRun !== null && (
        <TestRunNote
          id={noteId}
          target={testRun.target}
          pending={testRun.pending}
        />
      )}
    </ComposerPrimitive.Root>
  );
};

/**
 * "Send" stays available while the agent works (FR-16); stopping the agent is "Interrupt". With the action
 * chip a submit button "Create and test" stands in its place.
 */
const ComposerAction: FC<{
  sendDisabled: boolean;
  /** The send button's tooltip: MC-4 while a tile failed to upload. */
  sendHint: string;
  /** The tooltip explains why the button is unavailable, so it shows on the disabled button too. */
  sendBlockedHint: boolean;
  actions: ReactNode;
  picker: ReactNode;
  testRun: TestRunStart | null;
}> = ({
  sendDisabled,
  sendHint,
  sendBlockedHint,
  actions,
  picker,
  testRun,
}) => {
  const t = useTranslations('chat');
  const { Submit: TestRunSubmit } = useShellServices().slots.testRun;

  return (
    <div className="relative order-4 flex items-center justify-between gap-3 pt-1.5 pr-[13px] pb-2 pl-3.5">
      <div className="flex min-w-8 items-center gap-1">{actions}</div>
      <div className="flex min-w-0 items-center gap-1">
        {picker}
        <AuiIf condition={(s) => s.thread.capabilities.dictation}>
          <AuiIf condition={(s) => s.composer.dictation == null}>
            <ComposerPrimitive.Dictate
              render={
                <TooltipIconButton
                  tooltip={t('composer.dictate')}
                  side="bottom"
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={COMPOSER_ICON_BUTTON}
                  aria-label={t('composer.startDictation')}
                />
              }
            >
              <MicIcon className="size-4" />
            </ComposerPrimitive.Dictate>
          </AuiIf>
          <AuiIf condition={(s) => s.composer.dictation != null}>
            <ComposerPrimitive.StopDictation
              render={
                <TooltipIconButton
                  tooltip={t('composer.stopDictation')}
                  side="bottom"
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={cn(COMPOSER_ICON_BUTTON, 'text-destructive')}
                  aria-label={t('composer.stopDictation')}
                />
              }
            >
              <SquareIcon className="size-3.5 animate-pulse fill-current" />
            </ComposerPrimitive.StopDictation>
          </AuiIf>
        </AuiIf>
        <FeedInterrupt />
        <AuiIf condition={(s) => !shouldShowComposerResume(s)}>
          {testRun !== null ? (
            <TestRunSubmit target={testRun.target} pending={testRun.pending} />
          ) : (
            // The form's own submit button (conversation-files KD-2): the library's "Send" stays disabled without
            // text, so a message with only files could not go.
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
          )}
        </AuiIf>
        <AuiIf condition={shouldShowComposerResume}>
          <ComposerPrimitive.Resume
            render={
              <TooltipIconButton
                tooltip={t('composer.resume')}
                side="bottom"
                type="button"
                variant="default"
                size="icon"
                className={COMPOSER_SEND_BUTTON}
                aria-label={t('composer.resume')}
              />
            }
          >
            <PlayIcon className="size-4" />
          </ComposerPrimitive.Resume>
        </AuiIf>
      </div>
    </div>
  );
};
