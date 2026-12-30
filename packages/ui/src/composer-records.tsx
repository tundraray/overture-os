'use client';
import { useFormatter, useLocale, useTranslations } from 'use-intl';
import {
  Bot,
  LayoutGrid,
  Package,
  ScrollText,
  Workflow,
  WandSparklesIcon,
  FlaskConicalIcon,
  type LucideIcon,
} from 'lucide-react';
import {
  isStartableKind,
  type ChipRecord,
  type RecordKind,
  type CurrentUser,
  type RecordSummary,
} from '@overture-os/contracts';
import { canUseInChat } from '@overture-os/client';
import { builtinName } from './builtin-name';
import { ComposerActionRow } from './composer-add-menu';
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from './dropdown-menu';

export const TEST_RUN_ICON = FlaskConicalIcon;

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
  user: Pick<CurrentUser, 'trainOwn' | 'trainingCapUsd'> | null,
  template: (text: string) => void,
  testRun: () => void,
): ComposerCommand[] {
  const t = useTranslations('chat.composer');
  const tLibrary = useTranslations('library');
  const format = useFormatter();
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
      hint: t('testRun.hint', {
        cap: format.number(user.trainingCapUsd, 'usd'),
      }),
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
};

export function useComposerRecords(records: Iterable<RecordSummary>) {
  const locale = useLocale();
  const tLibrary = useTranslations('library');
  const rows = [...records].filter(canUseInChat).map((record) => ({
    chip: {
      id: record.id,
      kind: record.kind,
      name: builtinName(record, locale === 'ru' ? 'ru' : 'en'),
    },
    icon: RECORD_KIND_ICON[record.kind],
    hint: record.description,
    source:
      record.plugin === null
        ? null
        : tLibrary('label.plugin', { name: record.plugin.name }),
    manual: !record.offerInChat,
  }));
  return {
    agents: rows.filter((row) => isStartableKind(row.chip.kind)),
    skills: rows.filter((row) => row.chip.kind === 'skill'),
  };
}

export function RecordChoices({
  agents,
  skills,
  commands,
  chooseRecord,
}: {
  agents: readonly ChatRecordRow[];
  /** `null` — the conversation takes no skills, and their group is absent. */
  skills: readonly ChatRecordRow[] | null;
  commands: readonly ComposerCommand[];
  chooseRecord: (chip: ChipRecord) => void;
}) {
  const t = useTranslations('chat.composer');
  return (
    <>
      {' '}
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel>{t('agents')}</DropdownMenuLabel>
        {agents.length === 0 ? (
          <DropdownMenuItem disabled>{t('noAgents')}</DropdownMenuItem>
        ) : (
          agents.map((agent) => (
            <ComposerActionRow
              key={agent.chip.id}
              icon={agent.icon}
              name={agent.chip.name}
              source={agent.source}
              hint={agent.hint}
              onClick={() => chooseRecord(agent.chip)}
            />
          ))
        )}
      </DropdownMenuGroup>
      {skills !== null && (
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t('skills')}</DropdownMenuLabel>
          {skills.length === 0 ? (
            <DropdownMenuItem disabled>{t('noSkills')}</DropdownMenuItem>
          ) : (
            skills.map((skill) => (
              <ComposerActionRow
                key={skill.chip.id}
                icon={skill.icon}
                name={skill.chip.name}
                source={skill.source}
                hint={skill.hint}
                // CM-01: a skill agents do not take by themselves says so.
                mark={skill.manual ? t('manual') : null}
                onClick={() => chooseRecord(skill.chip)}
              />
            ))
          )}
        </DropdownMenuGroup>
      )}
      <DropdownMenuSeparator />
      {commands.map((command) => (
        <ComposerActionRow
          key={command.key}
          icon={command.icon}
          name={command.name}
          hint={command.hint}
          onClick={command.run}
        />
      ))}
    </>
  );
}
