'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import {
  ALL_SERVERS,
  type Hypothesis,
  type Script,
  type SkillContent,
  type TrainingView,
  type VersionSkill,
} from '@overture-os/contracts';

import {
  DisclosureButton,
  ProcedureDefinitionView,
  StateBadge,
} from '../../elements';
import { formatRecordModel } from '../../lib';
import { AgentScriptChange } from '../library/agent-script-change';
import { SkillContentView } from '../library/definition-view';

import { HEADING, PART } from './styles';

type Version = TrainingView['versions'][number];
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
 * What a version changes against the one it is compared with — instructions "Before" over "After", models, sub-agents,
 * servers, procedures, skills, then scripts —, and the trainer's hypothesis about it.
 */
export function VersionChanges({
  compared: { texts: base },
  version: { number, texts: proposed, hypothesis },
}: {
  compared: Version;
  version: Version;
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

  const lines: {
    key: string;
    text: string;
    mark?: ListChange['change'];
  }[] = [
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

  return (
    <>
      <section className="flex flex-col gap-3">
        <h2 className={HEADING}>
          {t('training.changes', { version: number })}
        </h2>
        {base.prompt !== proposed.prompt && (
          <PromptColumns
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
            <h3 className={PART}>{t('procedures.title')}</h3>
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
            <h3 className={PART}>{t('fields.skills')}</h3>
            <ul className="flex flex-col gap-2">
              {skills.map((skill) => (
                <SkillChangeItem key={skill.skill.recordId} skill={skill} />
              ))}
            </ul>
          </div>
        )}
        {scripts.length > 0 && (
          <div className="divide-border flex flex-col divide-y">
            {scripts.map((script) => (
              <AgentScriptChange
                key={script.name}
                before={script.before}
                after={script.after}
              />
            ))}
          </div>
        )}
      </section>
      {hypothesis !== null && <HypothesisPart hypothesis={hypothesis} />}
    </>
  );
}

const HYPOTHESIS_PARTS = [
  'observation',
  'change',
  'expectedEffect',
  'risk',
] as const satisfies readonly (keyof Hypothesis)[];

function HypothesisPart({ hypothesis }: { hypothesis: Hypothesis }) {
  const t = useTranslations('library.training');
  return (
    <section className="flex flex-col gap-2">
      <h2 className={HEADING}>{t('hypothesis')}</h2>
      <dl className="flex flex-col gap-2">
        {HYPOTHESIS_PARTS.map((part) => (
          <div key={part}>
            <dt className="text-muted-foreground text-caption">
              {t(`hypothesisParts.${part}`)}
            </dt>
            <dd className="text-foreground text-ui break-words whitespace-pre-wrap">
              {hypothesis[part]}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

type SkillChange = {
  change: 'removed' | 'added' | 'new' | 'newVersion';
  skill: VersionSkill;
  /** The text a new version replaces, when the compared version has the skill. */
  before?: SkillContent | undefined;
};

/**
 * The version's skills against the compared one's, by record: the ones it drops, connects, writes anew or gives a new
 * version. A skill both pin at the same version is no change, even when the trainer wrote it earlier.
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
    if (pinned !== undefined) {
      return [{ change: 'newVersion', skill, before: pinned.content }];
    }
    if (skill.draft === null) return [{ change: 'added', skill }];

    return [{ change: skill.draft === 'new' ? 'new' : 'newVersion', skill }];
  }),
];

/** A skill's line with its mark; a written skill opens its text, a new version its text before and after. */
function SkillChangeItem({
  skill: { change, skill, before },
}: {
  skill: SkillChange;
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
      {change === 'new' && (
        <p className="text-muted-foreground text-caption">
          {t('training.newSkillNote')}
        </p>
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
              {change === 'new' ? (
                <SkillContentView content={skill.content} />
              ) : (
                <>
                  {before !== undefined && (
                    <SkillText
                      label={t('scripts.change.before')}
                      content={before}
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
  title,
  before,
  after,
}: {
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
      <h3 className={PART}>{title}</h3>
      <div className="flex flex-col gap-3">
        {column(t('before'), before)}
        {column(t('after'), after)}
      </div>
    </div>
  );
}
