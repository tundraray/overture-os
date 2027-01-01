'use client';

import { useAui, useAuiState } from '@assistant-ui/react';
import { ClockIcon, PlugIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  isNewChatTarget,
  TEST_RUN_ACTION,
  type SeedTarget,
} from '@overture-os/client';
import { ACCOUNT_PATH } from '@overture-os/contracts';

import {
  ComposerActionRow,
  ComposerAddMenu,
  DropdownMenuSeparator,
} from '../../../elements';
import { focusShellTarget, shellTargetElement, useLogger } from '../../../lib';
import {
  useComposerFocusTarget,
  useIsAssistant,
  useShellServices,
  type TourStepName,
} from '../../../lib/shell';
import {
  RecordChoices,
  ShellLink,
  useCliUnavailable,
  useComposerRecords,
  useRecordCommands,
  type ChatRecordRow,
} from '../../../shared';
import { useFeedSelector } from '../feed/feed-context';
import { insertPrompt, MyPromptsAction, MyPromptsDialog } from '../my-prompts';
import { SendLaterDialog } from '../send-later-dialog';

import { useAttachFiles } from './composer-file-row';

/**
 * «+» of a conversation's composer: «Attach files» first opens the system file picker, and
 * each chosen file becomes a tile of this composer; a library agent usable in chat or any skill the user sees
 * becomes one more chip of the composer, and the agent
 * commands it shares with `/` put the library's template text or the test-run chip — all stay on this conversation,
 * like "Use in chat" without the move. «My prompts» opens its dialog, which puts a sent text
 * where the field's selection was; «Send later» opens its dialog, which delays the field's message. In a trainer's
 * conversation only «Attach files» stands, for a CLI «My prompts» too.
 */
export function ComposerActions({
  target,
  cli,
}: {
  target: SeedTarget;
  /** The message goes to a CLI, which takes files and text only. */
  cli: boolean;
}) {
  const t = useTranslations('chat.composer');
  const { composerSeed } = useShellServices();
  const { agents, skills } = useChatRecords(target);
  const commands = useAgentCommands(target);
  const { currentUser } = useShellServices();
  // The field focus returns to: the beside conversation's own inside its tab.
  const field = useComposerFocusTarget();
  // The hint names the limit once the user is read.
  const maxFileMb = useStore(currentUser, (state) => state.user?.maxFileMb);
  const attach = useAttachFiles(target);
  const logger = useLogger();
  // An item that opens a dialog leaves focus to it: the dialog lives here, outside the menu that closes.
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [laterOpen, setLaterOpen] = useState(false);
  const insertPrompt = useInsertAtSelection();

  // «This conversation» needs a conversation with messages.
  const withMessages = useFeedSelector(
    (state) => state.view?.kind === 'thread' && state.view.entries.length > 0,
    false,
  );

  const canSendLater = useCanSendLater(target, withMessages);

  // A trainer's message — a training's or a test run's — takes files and text only.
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
          focusShellTarget(field, logger);
        }}
        field={
          promptsOpen || laterOpen ? false : () => shellTargetElement(field)
        }
        tour={'composer-add' satisfies TourStepName}
      >
        {(choose) =>
          !trainerDialog && (
            <>
              <MyPromptsAction onClick={() => setPromptsOpen(true)} />
              {!cli && (
                <>
                  {canSendLater && (
                    <ComposerActionRow
                      icon={ClockIcon}
                      name={t('later.name')}
                      onClick={() => setLaterOpen(true)}
                    />
                  )}
                  <DropdownMenuSeparator />
                  <RecordChoices
                    agents={agents}
                    skills={skills}
                    commands={commands}
                    chooseRecord={(row) =>
                      composerSeed.put(target, seedOfRow(row, target))
                    }
                    onChoose={choose}
                  />
                  <ComposerActionRow
                    icon={PlugIcon}
                    name={t('connections')}
                    render={<ShellLink href={ACCOUNT_PATH} />}
                  />
                </>
              )}
            </>
          )
        }
      </ComposerAddMenu>
      <MyPromptsDialog
        open={promptsOpen}
        onOpenChange={setPromptsOpen}
        threadId={!isNewChatTarget(target) && withMessages ? target : null}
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

/** «Send later» needs a conversation with messages, and a text or files in the field, every file uploaded. */
function useCanSendLater(target: SeedTarget, withMessages: boolean): boolean {
  const { composerSeed } = useShellServices();
  const tiles = useStore(composerSeed, (state) => state.files.get(target));
  const empty = useAuiState((s) => s.composer.text.trim() === '');
  return (
    !isNewChatTarget(target) &&
    withMessages &&
    (tiles ?? []).every((tile) => tile.status === 'uploaded') &&
    (!empty || (tiles?.length ?? 0) > 0)
  );
}

/**
 * Puts `text` in place of the message field's selection: the field lost focus to a dialog, and
 * its `selectionStart` and `selectionEnd` stayed. Focus returns to the field with the caret after the text.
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

/** A command of the composer: a row of «+» and of the `/` list. */
export function useAgentCommands(target: SeedTarget) {
  const { composerSeed, currentUser } = useShellServices();
  const user = useStore(currentUser, (state) => state.user);
  return useRecordCommands(
    user,
    (text) => composerSeed.put(target, { text }),
    () => composerSeed.put(target, { action: TEST_RUN_ACTION }),
  );
}

function useLibraryRecords() {
  const { libraryIndex } = useShellServices();
  const records = useStore(libraryIndex, (state) => state.records);
  return useComposerRecords(records?.values() ?? [], useCliUnavailable());
}

/** The records the target's composer offers; the assistant works without skills, so there `skills` is `null`, and in no project, so a CLI cannot start. */
export function useChatRecords(target: SeedTarget) {
  const { agents, skills } = useLibraryRecords();
  return useIsAssistant(target)
    ? { agents: agents.filter((agent) => agent.cli === null), skills: null }
    : { agents, skills };
}

/** The agents a task may be given to: a CLI works only in a conversation. */
export function useChatAgents() {
  return useLibraryRecords().agents.filter((agent) => agent.cli === null);
}

/** What a chosen row puts in the field: in a new chat a CLI becomes its agent, elsewhere it is a record like any other. */
export const seedOfRow = ({ chip, cli }: ChatRecordRow, target: SeedTarget) =>
  cli !== null && isNewChatTarget(target)
    ? { cli: { cli: cli.executor, id: chip.id, name: chip.name } }
    : { record: chip };
