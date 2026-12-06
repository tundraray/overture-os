'use client';

import { useRef, useState } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import {
  ClockIcon,
  FlaskConicalIcon,
  PaperclipIcon,
  PlugIcon,
  PlusIcon,
  StarIcon,
  WandSparklesIcon,
  type LucideIcon,
} from 'lucide-react';
import { useAui, useAuiState } from '@assistant-ui/react';
import { isStartableKind, type ChipRecord } from '@overture-os/contracts';
import { useStore } from 'zustand';
import { COMPOSER_ICON_BUTTON } from '@/features/chat/thread/composer-classes';
import { RECORD_KIND_ICON } from '@/features/library/record-label';
import { useShellServices } from '@/lib/shell/shell-services';
import type { TourStepName } from '@/lib/shell/tour-step';
import { ShellLink } from '@/components/shell-link';
import { StateBadge } from '@/components/state-badge';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { builtinName } from '@/i18n/builtin-name';
import { focusShellTarget, shellTargetElement } from '@/lib/focus';
import { useComposerFocusTarget } from '@/lib/shell/beside-tab';
import { canUseInChat } from '@/features/library/record-rules';
import { ACCOUNT_PATH } from '@/lib/shell-route';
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
export const TEST_RUN_ICON = FlaskConicalIcon;

/**
 * «+» of a conversation's composer: «Attach files» first (conversation-files CF-01) opens the system file picker, and
 * each chosen file becomes a tile of this composer; a library agent usable in chat or any skill the employee sees (plugins CM-01)
 * becomes the composer's chip, and the agent
 * commands it shares with `/` put the library's template text or the test-run chip — all stay on this conversation,
 * like "Use in chat" without the move. «My prompts» (composer-context PM-01) opens its dialog, which puts a sent text
 * where the field's selection was; «Send later» opens its dialog, which delays the field's message. In a trainer's
 * conversation only «Attach files» stands.
 */
export function ComposerActions({ target }: { target: SeedTarget }) {
  const t = useTranslations('chat.composer');
  const { composerSeed } = useShellServices();
  const agents = useChatAgents();
  const skills = useChatSkills();
  const commands = useAgentCommands(target);
  const { currentUser } = useShellServices();
  // The field focus returns to: the beside conversation's own inside its tab (feed-widgets design-beside.md, KD-5).
  const field = useComposerFocusTarget();
  // MC-1: the hint names the limit once the employee is read.
  const maxFileMb = useStore(currentUser, (state) => state.user?.maxFileMb);
  const picker = useRef<HTMLInputElement>(null);
  // conversation-files KD-2: with the chip «Create and test an agent» the item adds nothing.
  const attach = useAttachFiles(target);
  // A chosen item sends focus to the message field when the menu closes; any other close returns it to «+».
  const [chose, setChose] = useState(false);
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
      <input
        ref={picker}
        type="file"
        name="attach"
        multiple
        hidden
        onChange={(event) => {
          const input = event.currentTarget;
          attach?.(Array.from(input.files ?? []));
          focusShellTarget(field);
          // The same file can be chosen again.
          input.value = '';
        }}
      />
      <DropdownMenu
        onOpenChange={(open, { reason }) =>
          setChose(!open && reason === 'item-press')
        }
      >
        <DropdownMenuTrigger
          render={
            <TooltipIconButton
              tooltip={t('add')}
              side="bottom"
              type="button"
              variant="ghost"
              size="icon"
              className={COMPOSER_ICON_BUTTON}
              aria-label={t('add')}
              data-tour={'composer-add' satisfies TourStepName}
            />
          }
        >
          <PlusIcon className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          finalFocus={
            promptsOpen || laterOpen
              ? false
              : chose
                ? () => shellTargetElement(field)
                : true
          }
          className="max-h-[min(20rem,var(--available-height))] w-sm max-w-[calc(100vw-2rem)]"
        >
          <ActionRow
            icon={PaperclipIcon}
            name={t('attach.name')}
            hint={
              maxFileMb === undefined
                ? t('attach.hintUnknown')
                : t('attach.hint', { max: maxFileMb })
            }
            disabled={attach === null}
            onClick={() => picker.current?.click()}
          />
          {!trainerDialog && (
            <>
              <ActionRow
                icon={StarIcon}
                name={t('prompts.name')}
                hint={t('prompts.hint')}
                onClick={() => setPromptsOpen(true)}
              />
              {later !== null && (
                <ActionRow
                  icon={ClockIcon}
                  name={t('later.name')}
                  hint={t(`later.${later}`)}
                  disabled={later !== 'hint'}
                  onClick={() => setLaterOpen(true)}
                />
              )}
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t('agents')}</DropdownMenuLabel>
                {agents.length === 0 ? (
                  <DropdownMenuItem disabled>{t('noAgents')}</DropdownMenuItem>
                ) : (
                  agents.map((agent) => (
                    <ActionRow
                      key={agent.chip.id}
                      icon={agent.icon}
                      name={agent.chip.name}
                      source={agent.source}
                      hint={agent.hint}
                      onClick={() =>
                        composerSeed.put(target, { record: agent.chip })
                      }
                    />
                  ))
                )}
              </DropdownMenuGroup>
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t('skills')}</DropdownMenuLabel>
                {skills.length === 0 ? (
                  <DropdownMenuItem disabled>{t('noSkills')}</DropdownMenuItem>
                ) : (
                  skills.map((skill) => (
                    <ActionRow
                      key={skill.chip.id}
                      icon={skill.icon}
                      name={skill.chip.name}
                      source={skill.source}
                      hint={skill.hint}
                      // CM-01: a skill agents do not take by themselves says so.
                      mark={skill.manual ? t('manual') : null}
                      onClick={() =>
                        composerSeed.put(target, { record: skill.chip })
                      }
                    />
                  ))
                )}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              {commands.map((command) => (
                <ActionRow
                  key={command.key}
                  icon={command.icon}
                  name={command.name}
                  hint={command.hint}
                  onClick={command.run}
                />
              ))}
              <ActionRow
                icon={PlugIcon}
                name={t('connections')}
                hint={t('connectionsHint')}
                render={<ShellLink href={ACCOUNT_PATH} />}
              />
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <MyPromptsDialog
        open={promptsOpen}
        onOpenChange={setPromptsOpen}
        threadId={target !== NEW_THREAD_TARGET && withMessages ? target : null}
        onChoose={insertPrompt}
        finalFocus={() => shellTargetElement(field)}
      />
      {later !== null && (
        <SendLaterDialog
          open={laterOpen}
          onOpenChange={setLaterOpen}
          target={target}
          finalFocus={() => shellTargetElement(field)}
        />
      )}
    </>
  );
}

/**
 * «Send later» of «+» (composer-context PM-01, AC-11.5): its hint, or the MC-2 reason it is unavailable — a conversation
 * without messages, a failed or uploading tile, a field without text or tiles. Null — no item: the chip «Create and test
 * an agent» starts a test run instead of sending.
 */
function useSendLaterState(
  target: SeedTarget,
  withMessages: boolean,
): 'hint' | 'noMessages' | 'failed' | 'uploading' | 'noText' | null {
  const { composerSeed } = useShellServices();
  const testRun = useStore(composerSeed, (state) => {
    const chip = state.chips.get(target);
    return chip !== undefined && 'action' in chip;
  });
  const tiles = useStore(composerSeed, (state) => state.files.get(target));
  const empty = useAuiState((s) => s.composer.text.trim() === '');
  if (testRun) return null;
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
    const [start, end] =
      field instanceof HTMLTextAreaElement
        ? [field.selectionStart, field.selectionEnd]
        : [current.length, current.length];
    aui.composer.setText(current.slice(0, start) + text + current.slice(end));
    // After the next paint the field holds the new text.
    requestAnimationFrame(() => {
      if (!(field instanceof HTMLTextAreaElement)) return;
      field.focus();
      field.setSelectionRange(start + text.length, start + text.length);
    });
    announcer.getState().announce('announce.promptInserted');
  };
}

/** A command of the composer: a row of «+» and of the `/` list (chat-scheduling KD-6). */
export type ComposerCommand = {
  key: string;
  icon: LucideIcon;
  name: string;
  hint: string;
  run: () => void;
};

/**
 * The agent commands «+» and `/` share: "Create an agent in chat" puts the library's template text, "Create and test
 * an agent" the test-run chip — the latter only for an employee who may train their own agents.
 */
export function useAgentCommands(target: SeedTarget): ComposerCommand[] {
  const t = useTranslations('chat.composer');
  const tLibrary = useTranslations('library');
  const format = useFormatter();
  const { composerSeed, currentUser } = useShellServices();
  const user = useStore(currentUser, (state) => state.user);
  const createAgent: ComposerCommand = {
    key: 'createAgent',
    icon: WandSparklesIcon,
    name: t('createAgent'),
    hint: t('createAgentHint'),
    run: () => composerSeed.put(target, { text: tLibrary('screen.template') }),
  };
  if (user?.trainOwn !== true) return [createAgent];
  return [
    createAgent,
    {
      key: 'testRun',
      icon: TEST_RUN_ICON,
      name: t('testRun.name'),
      hint: t('testRun.hint', {
        cap: format.number(user.trainingCapUsd, 'usd'),
      }),
      run: () => composerSeed.put(target, { action: TEST_RUN_ACTION }),
    },
  ];
}

/**
 * A library record usable in chat, as a row of "Agents" in «+» and in the `@` list (improvements KD-7). `source` —
 * "plugin {name}" of a plugin's record, the record label's source (MC-14): it tells it from a namesake of one's own.
 */
export type ChatAgent = {
  chip: ChipRecord;
  icon: LucideIcon;
  hint: string;
  source: string | null;
};

/** The rows of "Agents": the library's agents usable in chat, with the name in the interface's language. */
export function useChatAgents(): ChatAgent[] {
  return useChatRecords()
    .filter((row) => isStartableKind(row.chip.kind))
    .map(({ chip, icon, hint, source }) => ({ chip, icon, hint, source }));
}

/**
 * The rows of "Skills" in «+» and in the `/` list (plugins CM-01): every skill the employee sees, whatever its
 * auto-invocation.
 */
export function useChatSkills(): ChatRecordRow[] {
  return useChatRecords().filter((row) => row.chip.kind === 'skill');
}

/** A library record usable in chat; `manual` — agents do not take it by themselves (CM-01). */
type ChatRecordRow = ChatAgent & { manual: boolean };

/** The library's records usable in chat, with the name in the interface's language. */
function useChatRecords(): ChatRecordRow[] {
  const locale = useLocale();
  const tLibrary = useTranslations('library');
  const { libraryIndex } = useShellServices();
  const records = useStore(libraryIndex, (state) => state.records);
  return [...(records?.values() ?? [])].filter(canUseInChat).map((record) => ({
    chip: {
      id: record.id,
      kind: record.kind,
      name: builtinName(record, locale),
    },
    icon: RECORD_KIND_ICON[record.kind],
    hint: record.description,
    source:
      record.plugin === null
        ? null
        : tLibrary('label.plugin', { name: record.plugin.name }),
    manual: !record.offerInChat,
  }));
}

type ActionRowProps = Pick<
  Parameters<typeof DropdownMenuItem>[0],
  'onClick' | 'render' | 'disabled'
> & {
  icon: LucideIcon;
  name: string;
  /** The record's source after the name, as the record label puts it (" · plugin {name}"). */
  source?: string | null;
  hint: string;
  /** A source badge to the right of the name. */
  mark?: string | null;
};

function ActionRow({
  icon: Icon,
  name,
  source = null,
  hint,
  mark = null,
  ...item
}: ActionRowProps) {
  return (
    <DropdownMenuItem className="items-start py-1.5" {...item}>
      <Icon aria-hidden className="text-muted-foreground mt-0.5" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 gap-1">
          <span className="truncate">{name}</span>
          {source != null && (
            <span className="text-muted-foreground max-w-1/2 shrink-0 truncate">
              · {source}
            </span>
          )}
        </span>
        <span className="text-muted-foreground truncate text-xs leading-4">
          {hint}
        </span>
      </span>
      {mark !== null && <StateBadge variant="source">{mark}</StateBadge>}
    </DropdownMenuItem>
  );
}
