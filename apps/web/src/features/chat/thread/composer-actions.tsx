'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ClockIcon, PlugIcon } from 'lucide-react';
import { useAui, useAuiState } from '@assistant-ui/react';
import { ACCOUNT_PATH } from '@overture-os/contracts';
import { useStore } from 'zustand';
import { useShellServices } from '@/lib/shell/shell-services';
import type { TourStepName } from '@/lib/shell/tour-step';
import { ShellLink } from '@/components/shell-link';
import {
  ComposerAddMenu,
  MyPromptsAction,
  insertPrompt,
  ComposerActionRow,
  RecordChoices,
  useComposerRecords,
  useRecordCommands,
} from '@overture-os/ui';

import { focusShellTarget, shellTargetElement } from '@/lib/focus';
import { useComposerFocusTarget } from '@/lib/shell/beside-tab';
import {
  NEW_THREAD_TARGET,
  TEST_RUN_ACTION,
  type SeedTarget,
} from '@/lib/shell/composer-seed';
import { useAttachFiles } from '@/features/chat/thread/composer-file-row';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { MyPromptsDialog } from '@/features/chat/my-prompts';
import { SendLaterDialog } from '@/features/chat/send-later-dialog';

/** The icon of "Create and test an agent": its «+» row and its chip (create-and-test CT-01, CT-02). */
export { TEST_RUN_ICON } from '@overture-os/ui';

/**
 * «+» of a conversation's composer: «Attach files» first (conversation-files CF-01) opens the system file picker, and
 * each chosen file becomes a tile of this composer; a library agent usable in chat or any skill the user sees (plugins CM-01)
 * becomes one more chip of the composer, and the agent
 * commands it shares with `/` put the library's template text or the test-run chip — all stay on this conversation,
 * like "Use in chat" without the move. «My prompts» (composer-context PM-01) opens its dialog, which puts a sent text
 * where the field's selection was; «Send later» opens its dialog, which delays the field's message. In a trainer's
 * conversation only «Attach files» stands.
 */
export function ComposerActions({ target }: { target: SeedTarget }) {
  const t = useTranslations('chat.composer');
  const { composerSeed } = useShellServices();
  const { agents, skills } = useChatRecords();
  const commands = useAgentCommands(target);
  const { currentUser } = useShellServices();
  // The field focus returns to: the beside conversation's own inside its tab (feed-widgets design-beside.md, KD-5).
  const field = useComposerFocusTarget();
  // MC-1: the hint names the limit once the user is read.
  const maxFileMb = useStore(currentUser, (state) => state.user?.maxFileMb);
  const attach = useAttachFiles(target);
  // An item that opens a dialog leaves focus to it: the dialog lives here, outside the menu that closes.
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [laterOpen, setLaterOpen] = useState(false);
  const insertPrompt = useInsertAtSelection();
  // «This conversation» needs a conversation with messages (PH-01).
  const withMessages = useFeedSelector(
    (state) => state.view?.kind === 'thread' && state.view.entries.length > 0,
    false,
  );
  const later = useSendLaterState(target, withMessages);
  // A trainer's message — a training's or a test run's (trainer-continue TN-01) — takes files and text only.
  const trainerDialog = useFeedSelector(
    (state) => state.view?.training?.isRoot === true,
    false,
  );

  return (
    <>
      <ComposerAddMenu
        maxFileMb={maxFileMb}
        attach={(files) => {
          attach?.(files);
          focusShellTarget(field);
        }}
        field={
          promptsOpen || laterOpen ? false : () => shellTargetElement(field)
        }
        tour={'composer-add' satisfies TourStepName}
      >
        {!trainerDialog && (
          <>
            <MyPromptsAction onClick={() => setPromptsOpen(true)} />
            <ComposerActionRow
              icon={ClockIcon}
              name={t('later.name')}
              hint={t(`later.${later}`)}
              disabled={later !== 'hint'}
              onClick={() => setLaterOpen(true)}
            />
            <RecordChoices
              agents={agents}
              skills={skills}
              commands={commands}
              chooseRecord={(record) => composerSeed.put(target, { record })}
            />
            <ComposerActionRow
              icon={PlugIcon}
              name={t('connections')}
              hint={t('connectionsHint')}
              render={<ShellLink href={ACCOUNT_PATH} />}
            />
          </>
        )}
      </ComposerAddMenu>
      <MyPromptsDialog
        open={promptsOpen}
        onOpenChange={setPromptsOpen}
        threadId={target !== NEW_THREAD_TARGET && withMessages ? target : null}
        onChoose={insertPrompt}
        finalFocus={() => shellTargetElement(field)}
      />
      <SendLaterDialog
        open={laterOpen}
        onOpenChange={setLaterOpen}
        target={target}
        finalFocus={() => shellTargetElement(field)}
      />
    </>
  );
}

/**
 * «Send later» of «+» (composer-context PM-01, AC-11.5): its hint, or the MC-2 reason it is unavailable — a conversation
 * without messages, a failed or uploading tile, a field without text or tiles.
 */
function useSendLaterState(
  target: SeedTarget,
  withMessages: boolean,
): 'hint' | 'noMessages' | 'failed' | 'uploading' | 'noText' {
  const { composerSeed } = useShellServices();
  const tiles = useStore(composerSeed, (state) => state.files.get(target));
  const empty = useAuiState((s) => s.composer.text.trim() === '');
  if (target === NEW_THREAD_TARGET || !withMessages) return 'noMessages';
  if (tiles?.some((tile) => tile.status === 'failed') === true) return 'failed';
  if (tiles?.some((tile) => tile.status !== 'uploaded') === true)
    return 'uploading';
  if (empty && (tiles?.length ?? 0) === 0) return 'noText';
  return 'hint';
}

/**
 * Puts `text` in place of the message field's selection (composer-context DC-8): the field lost focus to a dialog, and
 * its `selectionStart` and `selectionEnd` stayed. Focus returns to the field with the caret after the text (MC-7).
 */
function useInsertAtSelection(): (text: string) => void {
  const aui = useAui();
  const { announcer } = useShellServices();
  const target = useComposerFocusTarget();
  return (text) => {
    const field = shellTargetElement(target);
    const current = aui.composer.getState().text;
    insertPrompt(field, current, text, (next) => aui.composer.setText(next));
    announcer.getState().announce('announce.promptInserted');
  };
}

/** A command of the composer: a row of «+» and of the `/` list (chat-scheduling KD-6). */
export function useAgentCommands(target: SeedTarget) {
  const { composerSeed, currentUser } = useShellServices();
  const user = useStore(currentUser, (state) => state.user);
  return useRecordCommands(
    user,
    (text) => composerSeed.put(target, { text }),
    () => composerSeed.put(target, { action: TEST_RUN_ACTION }),
  );
}

export function useChatRecords() {
  const { libraryIndex } = useShellServices();
  const records = useStore(libraryIndex, (state) => state.records);
  return useComposerRecords(records?.values() ?? []);
}

export function useChatAgents() {
  return useChatRecords().agents;
}
