'use client';

import {
  Bot,
  FlaskConicalIcon,
  LayoutGrid,
  Package,
  ScrollText,
  SquareTerminalIcon,
  WandSparklesIcon,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { useLocale, useMessages, useTranslations } from 'use-intl';

import {
  canUseInChat,
  cliExecutorOfRecord,
  recordPath,
} from '@overture-os/client';
import {
  isStartableKind,
  type ChipRecord,
  type CliExecutor,
  type CurrentUser,
  type RecordKind,
  type RecordSummary,
} from '@overture-os/contracts';

import {
  ComposerActionRow,
  DropdownMenuItem,
  DropdownMenuSeparator,
  MenuSub,
  SHORT_MENU_MAX,
} from '../elements';
import { builtinName, pluginName } from '../lib';

import { ShellLink } from './shell-link';

export const TEST_RUN_ICON = FlaskConicalIcon;

/** An agent of Codex or Claude Code, wherever its conversation or record is named. */
export const CLI_ICON = SquareTerminalIcon;

export const RECORD_KIND_ICON: Record<RecordKind, LucideIcon> = {
  agent: Bot,
  deep_agent: Workflow,
  skill: ScrollText,
  plugin: Package,
  app: LayoutGrid,
};

export type ComposerCommand = {
  key: string;
  icon: LucideIcon;
  name: string;
  hint: string;
  run: () => void;
};

/**
 * The agent commands «+» and `/` share: "Create an agent in chat" puts the library's template text, "Create and test
 * an agent" the test-run chip — the latter only for a user who may train their own agents.
 */
export function useRecordCommands(
  user: Pick<CurrentUser, 'trainOwn'> | null,
  template: (text: string) => void,
  testRun: () => void,
): ComposerCommand[] {
  const t = useTranslations('chat.composer');
  const tLibrary = useTranslations('library');

  const createAgent: ComposerCommand = {
    key: 'createAgent',
    icon: WandSparklesIcon,
    name: t('createAgent'),
    hint: t('createAgentHint'),
    run: () => template(tLibrary('screen.template')),
  };

  if (user?.trainOwn !== true) return [createAgent];

  return [
    createAgent,
    {
      key: 'testRun',
      icon: TEST_RUN_ICON,
      name: t('testRun.name'),
      hint: t('testRun.hint'),
      run: testRun,
    },
  ];
}

export type ChatRecordRow = {
  chip: ChipRecord;
  icon: LucideIcon;
  hint: string;
  source: string | null;
  manual: boolean;
  /** The CLI of an agent and the reason it cannot start here; null for a record that runs on a model. */
  cli: {
    executor: CliExecutor;
    pluginId: string | null;
    unavailable: CliUnavailable | null;
  } | null;
};

/** Why a CLI cannot start here, in a few words, and whether its plugin's page tells what to do about it. */
export type CliUnavailable = { reason: string; fixable: boolean };

export function useComposerRecords(
  records: Iterable<RecordSummary>,
  cliUnavailable: (executor: CliExecutor) => CliUnavailable | null,
) {
  const locale = useLocale();
  const { common } = useMessages();
  const tLibrary = useTranslations('library');

  const cliOf = (record: RecordSummary): ChatRecordRow['cli'] => {
    const executor = cliExecutorOfRecord(record);
    return executor === null
      ? null
      : {
          executor,
          pluginId: record.plugin?.id ?? null,
          unavailable: cliUnavailable(executor),
        };
  };

  const rows = [...records].filter(canUseInChat).map((record) => {
    const cli = cliOf(record);
    return {
      cli,
      chip: {
        id: record.id,
        kind: record.kind,
        name: builtinName(record, locale === 'ru' ? 'ru' : 'en'),
      },
      icon: cli === null ? RECORD_KIND_ICON[record.kind] : CLI_ICON,
      hint: cli?.unavailable?.reason ?? record.description,
      source:
        record.plugin === null
          ? null
          : tLibrary('label.plugin', {
              name: pluginName(common.builtinNames, record.plugin),
            }),
      manual: !record.offerInChat,
    };
  });

  return {
    agents: rows.filter((row) => isStartableKind(row.chip.kind)),
    skills: rows.filter((row) => row.chip.kind === 'skill'),
  };
}

/** An agent of the menu; one whose CLI is not ready stays in its place with the reason and the way to the fix. */
function AgentChoice({
  agent: { chip, icon, source, hint, cli },
  onChoose,
}: {
  agent: ChatRecordRow;
  onChoose: () => void;
}) {
  const t = useTranslations('chat.cli');
  const unavailable = cli?.unavailable ?? null;
  return (
    <>
      <ComposerActionRow
        icon={icon}
        name={chip.name}
        source={source}
        hint={hint}
        disabled={unavailable !== null}
        onClick={onChoose}
      />
      {unavailable?.fixable === true && cli?.pluginId != null && (
        <DropdownMenuItem
          className="pl-8"
          render={<ShellLink href={recordPath(cli.pluginId)} />}
        >
          {t('howToFix', { cli: chip.name })}
        </DropdownMenuItem>
      )}
    </>
  );
}

/** The «+» menu's submenus: the agents with the commands that make one, and the skills when there are any. */
export function RecordChoices({
  agents,
  skills,
  commands,
  chooseRecord,
  onChoose,
}: {
  agents: readonly ChatRecordRow[];
  /** `null` — the conversation takes no skills. */
  skills: readonly ChatRecordRow[] | null;
  commands: readonly ComposerCommand[];
  chooseRecord: (row: ChatRecordRow) => void;
  /** Any row was chosen. */
  onChoose: () => void;
}) {
  const t = useTranslations('chat.composer');

  const choose = (row: ChatRecordRow) => {
    onChoose();
    chooseRecord(row);
  };

  return (
    <>
      <MenuSub
        title={t('agents')}
        searchLabel={
          agents.length > SHORT_MENU_MAX ? t('findAgent') : undefined
        }
        className="w-sm max-w-[calc(100vw-2rem)]"
        trigger={
          <>
            <Bot aria-hidden className="text-muted-foreground" />
            {t('agents')}
          </>
        }
      >
        {agents.map((agent) => (
          <AgentChoice
            key={agent.chip.id}
            agent={agent}
            onChoose={() => choose(agent)}
          />
        ))}
        {agents.length > 0 && <DropdownMenuSeparator />}
        {commands.map((command) => (
          <ComposerActionRow
            key={command.key}
            icon={command.icon}
            name={command.name}
            hint={command.hint}
            onClick={() => {
              onChoose();
              command.run();
            }}
          />
        ))}
      </MenuSub>
      {skills !== null && skills.length > 0 && (
        <MenuSub
          title={t('skills')}
          searchLabel={
            skills.length > SHORT_MENU_MAX ? t('findSkill') : undefined
          }
          className="w-sm max-w-[calc(100vw-2rem)]"
          trigger={
            <>
              <ScrollText aria-hidden className="text-muted-foreground" />
              {t('skills')}
            </>
          }
        >
          {skills.map((skill) => (
            <ComposerActionRow
              key={skill.chip.id}
              icon={skill.icon}
              name={skill.chip.name}
              source={skill.source}
              hint={skill.hint}
              // a skill agents do not take by themselves says so.
              mark={skill.manual ? t('manual') : null}
              onClick={() => choose(skill)}
            />
          ))}
        </MenuSub>
      )}
    </>
  );
}
