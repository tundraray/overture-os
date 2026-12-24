'use client';

import { useId, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  ALL_SERVERS,
  type Script,
  type SkillContent,
  type TrainingView,
  type VersionSkill,
  requestedFixOf,
  TEST_RUN_TASK_SUBJECTS,
  type TestRunTaskKey,
} from '@overture-os/contracts';
import { TaskStatusGlyph } from '@/components/agent-status';
import { DisclosureButton } from '@/components/script-toggle';
import { StateBadge } from '@/components/state-badge';
import { formatRecordModel } from '@/lib/agent-format';
import { SkillContentView } from '@/features/library/definition-view';
import { AgentScriptChange } from '@/features/library/agent-script-change';
import { ProcedureDefinitionView } from '@/features/library/procedure-definition';

export const HEADING = 'text-foreground text-heading font-semibold';

/** Money on the run tab; a cost under a cent reads «< 0,01 $» instead of «0,00 $». */
export function useUsdAmount(): (value: number) => string {
  const format = useFormatter();
  const t = useTranslations('formats');
  return (value) =>
    value > 0 && value < 0.01
      ? t('usdUnderCent', { amount: format.number(0.01, 'usd') })
      : format.number(value, 'usd');
}

/** A quality score on the run tab; no score reads as undefined. */
export function useQuality(): (value: number | null) => string {
  const format = useFormatter();
  const t = useTranslations('library.attempt');
  return (value) =>
    value === null ? t('undefined') : format.number(value, 'quality');
}

const isTestRunTask = (key: string): key is TestRunTaskKey =>
  Object.hasOwn(TEST_RUN_TASK_SUBJECTS, key);

/** The subject of a trainer's task in the page's language: a test run's by the catalogue, any other as it is stored. */
export function useTaskSubject(): (subject: string) => string {
  const t = useTranslations('chat.testRun.tasks');
  return (subject) => {
    const fix = requestedFixOf(subject);
    if (fix !== null) return t('requestedFix', { fix });
    const key = Object.keys(TEST_RUN_TASK_SUBJECTS)
      .filter(isTestRunTask)
      .find((one) => TEST_RUN_TASK_SUBJECTS[one] === subject);
    return key === undefined ? subject : t(key);
  };
}

/**
 * data-table.md, the two-line variant at every width: the panel is 360–480 px, so the run tab has one layout (TR-02). Each
 * row is its name, then its other cells through « · »; every cell names what its number belongs to.
 */
export function TwoLines({
  caption,
  rows,
}: {
  caption: string;
  rows: ReadonlyArray<{ key: string; name: string; cells: string[] }>;
}) {
  return (
    <ul aria-label={caption} className="divide-border flex flex-col divide-y">
      {rows.map((row) => (
        <li key={row.key} className="flex flex-col gap-0.5 py-2">
          <span className="text-foreground text-ui">{row.name}</span>
          <span className="text-muted-foreground text-caption tabular-nums">
            {row.cells.join(' · ')}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The trainer's course on a result screen; a task still in progress once the work ended reads as work that ended,
 * a test run's fix task closed without a round — as not needed with the icon of a task not started. */
export function PoolProgress({
  pool,
  ended,
  label,
}: {
  pool: TrainingView['pool'];
  ended: boolean;
  label: string;
}) {
  const tTaskStatus = useTranslations('agents.taskStatus');
  const taskSubject = useTaskSubject();
  return (
    <ul aria-label={label} className="divide-border flex flex-col divide-y">
      {pool.map((task) => {
        const unfinished = ended && task.status === 'in_progress';
        const skipped = task.skipped === true;
        return (
          <li key={task.number} className="flex items-start gap-2 py-1.5">
            <TaskStatusGlyph
              status={skipped ? 'pending' : task.status}
              ended={ended}
            />
            <span className="text-muted-foreground font-mono text-caption leading-5 tabular-nums">
              {task.number}
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="text-foreground text-ui break-words">
                {taskSubject(task.subject)}
              </span>
              <span className="text-muted-foreground text-caption leading-5">
                {tTaskStatus(
                  skipped ? 'skipped' : unfinished ? 'unfinished' : task.status,
                )}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

type VersionTexts = TrainingView['base'];
type ListChange = { name: string; change: 'new' | 'removed' };

/** Names the version adds, then names it drops. */
const listChanges = (
  before: readonly string[],
  after: readonly string[],
): ListChange[] => [
  ...after
    .filter((name) => !before.includes(name))
    .map((name) => ({ name, change: 'new' as const })),
  ...before
    .filter((name) => !after.includes(name))
    .map((name) => ({ name, change: 'removed' as const })),
];

/**
 * "What version {version} changes" (training-attempt.md, part 8): only what the version changes against the base —
 * instructions "Before" over "After", models, sub-agents, servers, procedures, skills, then scripts.
 */
export function VersionChanges({
  base,
  proposed,
  heading,
  level,
  newSkillNote,
}: {
  base: VersionTexts;
  proposed: VersionTexts;
  heading: string;
  /** The heading's level where the caller places it; the parts' headings sit one level below. */
  level: 2 | 4;
  /** The caption under a skill the version writes anew; a fix of a test run has none. */
  newSkillNote?: string;
}) {
  const t = useTranslations('library');
  const tFormats = useTranslations('formats');
  const model = (id: string | null) => formatRecordModel(tFormats, id);
  const server = (name: string) =>
    name === ALL_SERVERS ? t('team.allServers') : name;

  const kept = proposed.subagents.flatMap((after) => {
    const before = base.subagents.find((s) => s.name === after.name);
    return before === undefined ? [] : [{ before, after }];
  });
  const lines: Array<{
    key: string;
    text: string;
    mark?: ListChange['change'];
  }> = [
    ...(base.model === proposed.model
      ? []
      : [
          {
            key: 'model',
            text: t('training.agentModel', {
              before: model(base.model),
              after: model(proposed.model),
            }),
          },
        ]),
    ...kept
      .filter(({ before, after }) => before.model !== after.model)
      .map(({ before, after }) => ({
        key: `model:${after.name}`,
        text: t('training.subagentModel', {
          name: after.name,
          before: model(before.model),
          after: model(after.model),
        }),
      })),
    ...listChanges(
      base.subagents.map((s) => s.name),
      proposed.subagents.map((s) => s.name),
    ).map(({ name, change }) => ({
      key: `subagent:${name}`,
      text: t('training.subagent', { name }),
      mark: change,
    })),
    ...listChanges(base.servers, proposed.servers).map(({ name, change }) => ({
      key: `server:${name}`,
      text: t('training.server', { name: server(name) }),
      mark: change,
    })),
    ...kept.flatMap(({ before, after }) =>
      listChanges(before.servers, after.servers).map(({ name, change }) => ({
        key: `server:${after.name}:${name}`,
        text: t('training.subagentServer', {
          name: after.name,
          server: server(name),
        }),
        mark: change,
      })),
    ),
  ];
  const scripts = [
    ...new Set([...base.scripts, ...proposed.scripts].map((s) => s.name)),
  ]
    .map((name) => ({
      name,
      before: base.scripts.find((s) => s.name === name) ?? null,
      after: proposed.scripts.find((s) => s.name === name) ?? null,
    }))
    .filter(({ before, after }) => !sameScript(before, after));
  const procedures = [
    ...new Set(
      [...base.procedures, ...proposed.procedures].map((p) =>
        p.name.toLowerCase(),
      ),
    ),
  ]
    .map((name) => ({
      name,
      before: base.procedures.find((p) => p.name.toLowerCase() === name),
      after: proposed.procedures.find((p) => p.name.toLowerCase() === name),
    }))
    .filter(
      ({ before, after }) => JSON.stringify(before) !== JSON.stringify(after),
    );
  const skills = skillChanges(base.skills, proposed.skills);
  const Heading = level === 2 ? 'h2' : 'h4';
  const Part = level === 2 ? 'h3' : 'h5';

  return (
    <section className="flex flex-col gap-3">
      <Heading className={HEADING}>{heading}</Heading>
      {base.prompt !== proposed.prompt && (
        <PromptColumns
          heading={Part}
          title={t('training.agentPrompt')}
          before={base.prompt}
          after={proposed.prompt}
        />
      )}
      {kept
        .filter(({ before, after }) => before.prompt !== after.prompt)
        .map(({ before, after }) => (
          <PromptColumns
            key={after.name}
            heading={Part}
            title={t('training.subagentPrompt', { name: after.name })}
            before={before.prompt}
            after={after.prompt}
          />
        ))}
      {lines.length > 0 && (
        <ul className="flex flex-col gap-1">
          {lines.map((line) => (
            <li
              key={line.key}
              className="text-foreground text-ui flex flex-wrap items-center gap-1.5 break-words"
            >
              {line.text}
              {line.mark !== undefined && (
                <StateBadge variant="source">
                  {t(`scripts.change.${line.mark}`)}
                </StateBadge>
              )}
            </li>
          ))}
        </ul>
      )}
      {procedures.length > 0 && (
        <div className="flex flex-col gap-2">
          <Part className="text-foreground text-ui font-medium">
            {t('procedures.title')}
          </Part>
          {procedures.map(({ name, before, after }) => (
            <article key={name} className="flex flex-col gap-2">
              {before !== undefined && (
                <ProcedureDefinitionView
                  procedure={before}
                  mark={t(
                    after === undefined
                      ? 'scripts.change.removed'
                      : 'scripts.change.before',
                  )}
                />
              )}
              {after !== undefined && (
                <ProcedureDefinitionView
                  procedure={after}
                  mark={t(
                    before === undefined
                      ? 'scripts.change.new'
                      : 'scripts.change.after',
                  )}
                />
              )}
            </article>
          ))}
        </div>
      )}
      {skills.length > 0 && (
        <div className="flex flex-col gap-2">
          <Part className="text-foreground text-ui font-medium">
            {t('fields.skills')}
          </Part>
          <ul className="flex flex-col gap-2">
            {skills.map((skill) => (
              <SkillChangeItem
                key={skill.skill.recordId}
                skill={skill}
                note={skill.change === 'new' ? newSkillNote : undefined}
              />
            ))}
          </ul>
        </div>
      )}
      {scripts.length > 0 && (
        <div className="divide-border flex flex-col divide-y">
          {scripts.map((script) => (
            <AgentScriptChange
              heading={Part}
              key={script.name}
              before={script.before}
              after={script.after}
            />
          ))}
        </div>
      )}
    </section>
  );
}

type SkillChange =
  | { change: 'removed' | 'added'; skill: VersionSkill }
  | {
      change: 'new' | 'newVersion';
      skill: Extract<VersionSkill, { draft: 'new' | 'version' }>;
    };

/**
 * The version's skills against the base's, by record: the ones it drops, connects, writes anew or gives a new version.
 * A skill the base already pins at the same version is no change, even when an earlier fix of the run wrote it.
 */
const skillChanges = (
  base: readonly VersionSkill[],
  proposed: readonly VersionSkill[],
): SkillChange[] => [
  ...base
    .filter((skill) => !proposed.some((s) => s.recordId === skill.recordId))
    .map((skill) => ({ change: 'removed' as const, skill })),
  ...proposed.flatMap((skill): SkillChange[] => {
    const pinned = base.find((s) => s.recordId === skill.recordId);
    if (pinned?.version === skill.version) return [];
    if (skill.draft === 'new') return [{ change: 'new', skill }];
    if (skill.draft === 'version') return [{ change: 'newVersion', skill }];
    return pinned ? [] : [{ change: 'added', skill }];
  }),
];

/** A skill's line with its mark; a written skill opens its text, a new version its text before and after. */
function SkillChangeItem({
  skill: { change, skill },
  note,
}: {
  skill: SkillChange;
  note: string | undefined;
}) {
  const t = useTranslations('library');
  const textId = useId();
  const [open, setOpen] = useState(false);
  const mark =
    change === 'removed' || change === 'new'
      ? t(`scripts.change.${change}`)
      : t(`training.${change === 'added' ? 'skillAdded' : 'skillNewVersion'}`);
  return (
    <li className="flex flex-col gap-1">
      <span className="text-foreground text-ui flex flex-wrap items-center gap-1.5 break-words">
        {skill.name}
        <StateBadge variant="source">{mark}</StateBadge>
      </span>
      {note !== undefined && (
        <p className="text-muted-foreground text-caption">{note}</p>
      )}
      {(change === 'new' || change === 'newVersion') && (
        <>
          <DisclosureButton
            open={open}
            controls={textId}
            onToggle={() => setOpen((value) => !value)}
          >
            {t(open ? 'training.hideText' : 'training.showText')}
          </DisclosureButton>
          {open && (
            <div id={textId} className="flex flex-col gap-3">
              {skill.draft === 'new' ? (
                <SkillContentView content={skill.content} />
              ) : (
                <>
                  {skill.baseContent !== null && (
                    <SkillText
                      label={t('scripts.change.before')}
                      content={skill.baseContent}
                    />
                  )}
                  <SkillText
                    label={t('scripts.change.after')}
                    content={skill.content}
                  />
                </>
              )}
            </div>
          )}
        </>
      )}
    </li>
  );
}

function SkillText({
  label,
  content,
}: {
  label: string;
  content: SkillContent;
}) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-muted-foreground text-caption">{label}</p>
      <SkillContentView content={content} />
    </div>
  );
}

const sameScript = (before: Script | null, after: Script | null): boolean =>
  JSON.stringify(before) === JSON.stringify(after);

function PromptColumns({
  heading: Heading,
  title,
  before,
  after,
}: {
  heading: 'h3' | 'h5';
  title: string;
  before: string;
  after: string;
}) {
  const t = useTranslations('library.scripts.change');
  const column = (label: string, text: string) => (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <p className="text-muted-foreground text-caption">{label}</p>
      <p className="text-foreground text-ui break-words whitespace-pre-wrap">
        {text}
      </p>
    </div>
  );
  return (
    <div className="flex flex-col gap-1">
      <Heading className="text-foreground text-ui font-medium">{title}</Heading>
      <div className="flex flex-col gap-3">
        {column(t('before'), before)}
        {column(t('after'), after)}
      </div>
    </div>
  );
}
