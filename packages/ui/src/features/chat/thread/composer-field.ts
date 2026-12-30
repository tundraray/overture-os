'use client';

import {
  isOwnTextMessage,
  afterText,
  beforeText,
  holdsText,
  isNewChatTarget,
  NEW_THREAD_TARGET,
  type ComposerFile,
  type SeedTarget,
  type SendFailure,
  followUpload,
} from '@overture-os/client';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';
import { useAui, useAuiState } from '@assistant-ui/react';
import { createElement, useEffect, useRef, type ReactNode } from 'react';
import { useBesideTab } from '../../../lib/shell/beside-tab';
import { mainItemOf, selectMainItem } from '../../../lib/shell/main-thread';
import { useShellServices } from '../../../lib/shell/shell-services';
import { isFolderError, PlaceError } from '../cli/cli-place';
import { PlaceFailure } from '../cli/place-failure';
import { useFeedSelector } from '../feed/feed-context';
import { sendRefusalText } from '../../../send-refusal';
import { runningLink } from '../../library/library-errors';

/** Failures whose text went back to the field: a remounted composer does not paste it again. */
const returnedFailures = new WeakSet<object>();

/**
 * KD-4: the message did not go — the field gets its text back (the library cleared it before sending) and its tiles
 * as their uploads left them, still following them (conversation-files KD-1, KD-3); the failure line stands under it
 * until the next send: MC-16 for a library refusal (custom-agents Flow 2), MC-27 otherwise. A failed upload has no
 * line of its own: the failed tile's MC-4 line stands under the field. Text typed meanwhile stays after it; a field
 * that already holds the text, opened from its saved draft, is left as it is.
 * A field with a target takes the failure only once it is that target's own (`savedTarget`), after its saved draft:
 * put in earlier, the text would keep the draft out.
 * `newThreadFailure` — the failure of a new conversation's first message: that conversation was removed,
 * so the composer without a feed shows it, and the field of the conversation being removed does not.
 */
export const useSendFailure = (
  newThreadFailure: SendFailure | null,
  target: SeedTarget | undefined,
  savedTarget: SeedTarget | undefined,
): ReactNode => {
  const aui = useAui();
  const { composerSeed } = useShellServices();
  const t = useTranslations('errors');
  const tChat = useTranslations('chat');
  const failure = useFeedSelector(
    ({ sendFailure }) =>
      sendFailure?.conversationRemoved === true ? null : sendFailure,
    newThreadFailure,
  );

  const opening = target !== undefined && savedTarget === undefined;

  useEffect(() => {
    if (opening || failure === null || returnedFailures.has(failure)) return;
    returnedFailures.add(failure);
    const typed = aui.composer.getState().text;
    // A message of files alone had no text: the field gets no empty line before what was typed.
    if (!holdsText(typed, failure.text)) {
      // The draft may hold more than one returned message; this failure is only the last of them.
      const draft =
        target === undefined
          ? undefined
          : composerSeed.getState().typed.get(target);
      aui.composer.setText(
        draft !== undefined && holdsText(draft, failure.text)
          ? draft
          : beforeText(failure.text, typed),
      );
    }
    if (target === undefined || failure.files.length === 0) return;
    composerSeed.addFiles(target, failure.files);
    for (const tile of failure.files)
      if (tile.status === 'uploading') followUpload(composerSeed, target, tile);
  }, [aui, composerSeed, failure, opening, target]);

  if (failure === null || failure.uploadFailed) return null;
  if (failure.cause instanceof PlaceError) {
    // The row of the folder under this field shows it itself.
    if (target === NEW_THREAD_TARGET && isFolderError(failure.cause))
      return null;
    return createElement(PlaceFailure, {
      error: failure.cause,
      started: target === undefined || !isNewChatTarget(target),
    });
  }
  // The general line when the cause has no text of its own.
  return (
    sendRefusalText(t, failure.cause, failure.context, runningLink) ??
    tChat('sendFailed')
  );
};

export const NO_FILES: readonly ComposerFile[] = [];
/** The composer takes its target's template text once, when it appears (custom-agents KD-5). */
export function useSeedText(target: SeedTarget | undefined): void {
  const aui = useAui();
  const { composerSeed } = useShellServices();
  const textWaiting = useStore(
    composerSeed,
    (state) => target !== undefined && state.texts.has(target),
  );
  useEffect(() => {
    if (!textWaiting || target === undefined) return;
    const text = composerSeed.takeText(target);
    if (text !== null) aui.composer.setText(text);
  }, [aui, composerSeed, target, textWaiting]);
}

/**
 * composer-context KD-1: the field of `target` is saved after every change and, once the user is read, opens with
 * its saved content — the text only into an empty field, or in place of another target's draft, which the runtime leaves
 * in the field new chats and a conversation being created share. The runtime may give the target another field, which
 * then opens the same way; the caret lands after it as the value is set. The quote over
 * the field is saved and restored with it (KD-3): the target's quote in memory — the user's, or the one a branch of
 * "Ask aside" waits with — replaces the field's.
 */
export function useSavedField(target: SeedTarget | undefined): void {
  const aui = useAui();
  const { composerSeed, currentUser } = useShellServices();
  const known = useStore(currentUser, (state) => state.user !== null);
  const text = useAuiState((s) => s.composer.text);
  const quote = useAuiState((s) => s.composer.quote);
  const mainItemId = useAuiState((s) => selectMainItem(s)?.id);
  // The beside conversation's field is mounted anew for each conversation: it never holds another one's draft.
  const itemId = useBesideTab() === null ? mainItemId : undefined;
  const openedRef = useRef<SeedTarget | null>(null);
  useEffect(() => {
    if (!known || target === undefined) return;
    openedRef.current = target;
    const saved = composerSeed.open(target);
    const foreign =
      itemId !== undefined && composerSeed.takeField(itemId, target);
    if (foreign) aui.composer.setText(saved ?? '');
    else if (saved !== null && aui.composer.getState().text === '')
      aui.composer.setText(saved);
    const savedQuote = composerSeed.getState().quotes.get(target);
    if (foreign || savedQuote !== undefined) aui.composer.setQuote(savedQuote);
  }, [aui, composerSeed, itemId, known, target]);
  // Runs after the open above: it reads the field as the open left it, not the text this render saw, and what was typed
  // before the user was read.
  useEffect(() => {
    if (target === undefined || openedRef.current !== target) return;
    // The runtime has already put another, empty field here: the effect above opens it once its item is rendered.
    if (
      itemId !== undefined &&
      mainItemOf(aui.threads.getState())?.id !== itemId
    )
      return;
    const field = aui.composer.getState();
    composerSeed.type(target, field.text);
    composerSeed.quote(target, field.quote);
  }, [aui, composerSeed, itemId, known, target, text, quote]);
}

/**
 * The field of `target` puts the text waiting for it after its own. It runs after the hooks that open the field with
 * its saved text and its template text, so both are already there.
 */
export function useAppendedText(target: SeedTarget | undefined): void {
  const aui = useAui();
  const { composerSeed, currentUser } = useShellServices();
  const known = useStore(currentUser, (state) => state.user !== null);
  const waiting = useStore(
    composerSeed,
    (state) => target !== undefined && state.appended.has(target),
  );
  useEffect(() => {
    if (!known || !waiting || target === undefined) return;
    const text = composerSeed.takeAppended(target);
    if (text !== null)
      aui.composer.setText(afterText(aui.composer.getState().text, text));
  }, [aui, composerSeed, known, target, waiting]);
}

type FieldMessage = {
  readonly content: readonly {
    readonly type: string;
    readonly text?: string;
  }[];
  readonly metadata: { readonly custom: Record<string, unknown> };
};

/** The text of the last message the arrow up takes from the loaded window (composer-context KD-6); null — none. */
export function lastOwnText(
  messages: readonly FieldMessage[],
  trackerTask: boolean,
): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message === undefined) continue;
    const text = message.content
      .map((part) => (part.type === 'text' ? (part.text ?? '') : ''))
      .join('');
    if (
      isOwnTextMessage({ text, custom: message.metadata.custom }, trackerTask)
    )
      return text;
  }
  return null;
}
