'use client';

import { ChevronDown } from 'lucide-react';
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocale, useTranslations } from 'use-intl';

import type { ModelNames } from '@overture-os/client';
import {
  ALL_SERVERS,
  type AgentBodyContent,
  type DeepAgentContent,
  type MissingRight,
  type Subagent,
} from '@overture-os/contracts';

import { Button } from './button';
import { formatRecordModel } from './formats';
import { ProcedureDefinitionView } from './procedure-definition';
import type {
  ChangedField,
  RecordField,
  SubagentField,
} from './record-changes';
import { StateBadge } from './state-badge';
import { cn } from './utils';

/**
 * The card variant — a decision card that creates a record; the edit variant — one that edits it, with the changes marked;
 * the on-a-page variant — a record's page in the library or the panel; "Diagram" — the diagram panel beside the conversation.
 */
type DefinitionViewVariant = 'card' | 'edit' | 'page' | 'schema';

type ShownAgentContent = Omit<AgentBodyContent, 'skills'>;
type ShownDeepAgentContent = Omit<DeepAgentContent, 'skills'>;
type ShownBody =
  | { readonly kind: 'agent'; readonly content: ShownAgentContent }
  | { readonly kind: 'deep_agent'; readonly content: ShownDeepAgentContent };

export type DefinitionRecordLabel = (
  id: string,
) => { name: string; label?: ReactNode } | undefined;

type DefinitionViewProps = {
  definition: { readonly description: string } & ShownBody;
  missingRights: readonly MissingRight[];
  variant: DefinitionViewVariant;
  modelNames?: ModelNames;
  changes?: readonly ChangedField[];
  recordLabel: DefinitionRecordLabel;
  skills?: ReactNode;
};

const CAPTION = 'text-muted-foreground text-caption font-medium';
export function AgentDefinitionView({
  definition,
  missingRights,
  variant,
  modelNames,
  changes = [],
  recordLabel,
  skills,
}: DefinitionViewProps) {
  const marks = definitionMarks(changes);
  if (variant === 'schema')
    return <SchemaRows definition={definition} missingRights={missingRights} />;
  return definition.kind === 'agent' ? (
    <dl className="flex flex-col gap-2">
      <DescriptionRow description={definition.description} marks={marks} />
      <AgentRows
        content={definition.content}
        missing={missingServers(missingRights, null)}
        variant={variant}
        marks={marks}
        recordLabel={recordLabel}
        modelNames={modelNames}
        skills={skills}
      />
    </dl>
  ) : (
    <DeepAgentRows
      description={definition.description}
      content={definition.content}
      missingRights={missingRights}
      variant={variant}
      marks={marks}
      modelNames={modelNames}
      skills={skills}
    />
  );
}
/**
 * The marks of the edit variant (MC-24): "changed" on a changed row or subagent, "new" on an added subagent, and
 * "Removed: …" under the part that lost entries. Other variants get no changes, so nothing is marked.
 */
export type DefinitionMarks = {
  changed: (field: RecordField) => boolean;
  /** The entries a list field lost. */
  removed: (field: RecordField) => readonly string[];
  subagent: (name: string) => SubagentMark | null;
  removedSubagents: readonly string[];
};

type SubagentMark = {
  change: 'changed' | 'new';
  fields: readonly SubagentField[];
};

export function definitionMarks(
  changes: readonly ChangedField[],
): DefinitionMarks {
  const fieldChange = (field: RecordField) =>
    changes.find(
      (item): item is Extract<ChangedField, { field: RecordField }> =>
        item.field === field,
    );
  return {
    changed: (field) => fieldChange(field) !== undefined,
    removed: (field) => fieldChange(field)?.removed ?? [],
    subagent: (name) => {
      for (const item of changes) {
        if (item.field !== 'subagent' || item.subagent !== name) continue;
        if (item.change === 'changed')
          return { change: 'changed', fields: item.fields };
        if (item.change === 'new') return { change: 'new', fields: [] };
      }
      return null;
    },
    removedSubagents: changes.flatMap((item) =>
      item.field === 'subagent' && item.change === 'removed'
        ? [item.subagent]
        : [],
    ),
  };
}

/** "changed" or "new": a word in the source badge, not a colour (definition-view.md, Accessibility). */
function ChangeBadge({ change }: { change: SubagentMark['change'] }) {
  const t = useTranslations('agents.recordCard');
  return <StateBadge variant="source">{t(change)}</StateBadge>;
}

/** "Removed: …" under its part; nothing when the part lost nothing. */
function RemovedLine({ names }: { names: readonly string[] }) {
  const t = useTranslations('agents.recordCard');
  if (names.length === 0) return null;
  return (
    <span className={cn(CAPTION, 'block break-words')}>
      {t('removed', { what: names.join(', ') })}
    </span>
  );
}

type RowProps = {
  label: string;
  changed?: boolean;
  stacked?: boolean;
  children: ReactNode;
};

/**
 * label — value: the label left in a 140 px column from 560 px of width, above the value below it;
 * `stacked` — always above (variant "Diagram").
 */
export function DefinitionRow({
  label,
  changed = false,
  stacked = false,
  children,
}: RowProps) {
  return (
    <div
      className={cn(
        'grid gap-0.5',
        !stacked &&
          '@[35rem]:grid-cols-[8.75rem_minmax(0,1fr)] @[35rem]:gap-x-4',
      )}
    >
      <dt
        className={cn(
          CAPTION,
          'flex flex-wrap items-center gap-1.5',
          !stacked && '@[35rem]:pt-0.5',
        )}
      >
        {label}
        {changed && <ChangeBadge change="changed" />}
      </dt>
      <dd className="text-foreground min-w-0 text-ui">{children}</dd>
    </div>
  );
}

function DescriptionRow({
  description,
  marks,
}: {
  description: string;
  marks: DefinitionMarks;
}) {
  const tLibrary = useTranslations('library');
  return (
    <DefinitionRow
      label={tLibrary('fields.description')}
      changed={marks.changed('description')}
    >
      <span className="break-words whitespace-pre-wrap">
        {description === '' ? '—' : description}
      </span>
    </DefinitionRow>
  );
}

type AgentRowsProps = {
  content: ShownAgentContent;
  missing: readonly string[];
  variant: DefinitionViewVariant;
  marks: DefinitionMarks;
  recordLabel: DefinitionRecordLabel;
  modelNames?: ModelNames;
  /** The row "Skills", right after "Systems". */
  skills: ReactNode;
};

function AgentRows({
  content,
  missing,
  variant,
  marks,
  recordLabel,
  modelNames,
  skills,
}: AgentRowsProps) {
  const t = useTranslations('formats');
  const tLibrary = useTranslations('library');
  const removedAgents = marks.removed('agents');
  return (
    <>
      <DefinitionRow
        label={tLibrary('fields.prompt')}
        changed={marks.changed('prompt')}
      >
        <DefinitionLongText
          text={content.prompt}
          collapsible={variant !== 'page'}
        />
      </DefinitionRow>
      <DefinitionRow
        label={tLibrary('fields.model')}
        changed={marks.changed('model')}
      >
        {formatRecordModel(t, content.model, modelNames)}
      </DefinitionRow>
      <DefinitionRow
        label={tLibrary('fields.maxTurns')}
        changed={marks.changed('maxTurns')}
      >
        <span className="tabular-nums">{content.maxTurns}</span>
      </DefinitionRow>
      <DefinitionRow
        label={tLibrary('fields.servers')}
        changed={marks.changed('servers')}
      >
        <Servers servers={content.servers} missing={missing} />
        <RemovedLine names={marks.removed('servers')} />
      </DefinitionRow>
      {skills}
      <CapabilitiesRow />
      {(content.agents.length > 0 || removedAgents.length > 0) && (
        <DefinitionRow
          label={tLibrary('fields.agents')}
          changed={marks.changed('agents')}
        >
          {content.agents.length > 0 && (
            <StartableAgents ids={content.agents} recordLabel={recordLabel} />
          )}
          <RemovedAgents ids={removedAgents} recordLabel={recordLabel} />
        </DefinitionRow>
      )}
    </>
  );
}

/** "Removed: …" of startable agents, named from the live library list. */
function RemovedAgents({
  ids,
  recordLabel,
}: {
  ids: readonly string[];
  recordLabel: DefinitionRecordLabel;
}) {
  const t = useTranslations('library');
  const names = ids.map(
    (id) => recordLabel(id)?.name ?? t('label.unavailable', { kind: 'agent' }),
  );
  return <RemovedLine names={names} />;
}

/** The agents this agent may start, labelled from the live library list; an agent not in it is unavailable. */
function StartableAgents({
  ids,
  recordLabel,
}: {
  ids: readonly string[];
  recordLabel: DefinitionRecordLabel;
}) {
  const t = useTranslations('library');
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
      {ids.map((id, index) => {
        const summary = recordLabel(id);
        const comma =
          index < ids.length - 1 ? <span aria-hidden>,</span> : null;
        return (
          <span key={id} className="inline-flex min-w-0 items-center gap-0.5">
            {summary === undefined ? (
              <StateBadge state="off">
                {t('label.unavailable', { kind: 'agent' })}
              </StateBadge>
            ) : (
              (summary.label ?? summary.name)
            )}
            {comma}
          </span>
        );
      })}
    </span>
  );
}

/** "Sentry · Jira ⊖ not available to you", "no systems" or "all systems" (definition-view.md, part 4). */
function Servers({
  servers,
  missing,
}: {
  servers: readonly string[];
  missing: readonly string[];
}) {
  const t = useTranslations('library');
  if (servers.includes(ALL_SERVERS)) return <>{t('team.allServers')}</>;
  if (servers.length === 0) return <>{t('team.noServers')}</>;
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
      {servers.map((server, index) => (
        <span key={server} className="inline-flex items-center gap-1.5">
          {index > 0 && (
            <span aria-hidden className="text-muted-foreground">
              ·
            </span>
          )}
          {server}
          {missing.includes(server) && (
            <StateBadge state="off">{t('agentFields.unavailable')}</StateBadge>
          )}
        </span>
      ))}
    </span>
  );
}

/**
 * "Capabilities" (definition-view.md, part 13; deep-agents UXRD MC-27): the record's switched-on capabilities in words
 * through « · », "none" when none is on. List delegation is a deep agent's only, so others pass no `listDelegation`.
 */
function CapabilitiesRow({
  listDelegation = false,
  changed = false,
}: {
  listDelegation?: boolean;
  changed?: boolean;
}) {
  const t = useTranslations('library.definition');
  return (
    <DefinitionRow label={t('capabilities')} changed={changed}>
      {listDelegation ? t('capability.listDelegation') : t('capability.none')}
    </DefinitionRow>
  );
}

type DeepAgentRowsProps = {
  description: string;
  content: ShownDeepAgentContent;
  missingRights: readonly MissingRight[];
  variant: DefinitionViewVariant;
  marks: DefinitionMarks;
  modelNames?: ModelNames;
  /** The row "Skills", right after "Systems". */
  skills: ReactNode;
};

/** Parts 1–4 and 6–11 of a deep agent: the brief phrase stands before the team, the deep agent's own model last. */
function DeepAgentRows({
  description,
  content,
  missingRights,
  variant,
  marks,
  modelNames,
  skills,
}: DeepAgentRowsProps) {
  const t = useTranslations('formats');
  const tLibrary = useTranslations('library');
  return (
    <>
      <dl className="flex flex-col gap-2">
        <DescriptionRow description={description} marks={marks} />
      </dl>
      <p className={CAPTION}>{tLibrary('definition.brief')}</p>
      <dl className="flex flex-col gap-2">
        <DefinitionRow
          label={tLibrary('fields.prompt')}
          changed={marks.changed('prompt')}
        >
          <DefinitionLongText
            text={content.prompt}
            collapsible={variant !== 'page'}
          />
        </DefinitionRow>
        <DefinitionRow
          label={tLibrary('fields.servers')}
          changed={marks.changed('servers')}
        >
          <Servers
            servers={content.servers}
            missing={missingServers(missingRights, null)}
          />
          <RemovedLine names={marks.removed('servers')} />
        </DefinitionRow>
        {skills}
        <CapabilitiesRow
          listDelegation={content.listDelegation}
          changed={marks.changed('listDelegation')}
        />
        <DefinitionRow
          label={tLibrary('team.title', { count: content.subagents.length })}
        >
          <Team
            content={content}
            missingRights={missingRights}
            variant={variant}
            marks={marks}
            modelNames={modelNames}
          />
        </DefinitionRow>
        <DefinitionRow
          label={tLibrary('definition.finalSubagent')}
          changed={marks.changed('finalSubagent')}
        >
          {content.finalSubagent ?? tLibrary('definition.agentItself')}
        </DefinitionRow>
        <DefinitionRow
          label={tLibrary('definition.deepAgent')}
          changed={marks.changed('model') || marks.changed('maxTurns')}
        >
          <span className="tabular-nums">
            {tLibrary('definition.deepAgentSummary', {
              model: formatRecordModel(t, content.model, modelNames),
              maxTurns: content.maxTurns,
            })}
          </span>
        </DefinitionRow>
        {content.procedures.length > 0 && (
          <DefinitionRow label={tLibrary('procedures.title')}>
            <div className="flex flex-col gap-2">
              {content.procedures.map((procedure) => (
                <ProcedureDefinitionView
                  key={procedure.name}
                  procedure={procedure}
                />
              ))}
            </div>
          </DefinitionRow>
        )}
      </dl>
    </>
  );
}

type TeamProps = {
  content: ShownDeepAgentContent;
  missingRights: readonly MissingRight[];
  variant: DefinitionViewVariant;
  marks: DefinitionMarks;
  modelNames?: ModelNames;
};

/** The team as a set, not a queue: subagents in alphabetical order, without numbers or arrows. */
function Team({
  content,
  missingRights,
  variant,
  marks,
  modelNames,
}: TeamProps) {
  const listId = useId();
  const t = useTranslations('library.team');
  const locale = useLocale();
  const [details, setDetails] = useState(variant === 'page');
  const subagents = [...content.subagents].sort((a, b) =>
    a.name.localeCompare(b.name, locale),
  );

  return (
    <div className="flex flex-col gap-1">
      <span className={CAPTION}>{t('hint')}</span>
      <ul
        id={listId}
        aria-label={t('listLabel')}
        className="flex flex-col gap-1"
      >
        {subagents.map((subagent) => (
          <SubagentItem
            key={subagent.name}
            subagent={subagent}
            final={subagent.name === content.finalSubagent}
            missing={missingServers(missingRights, subagent.name)}
            details={details}
            mark={marks.subagent(subagent.name)}
            modelNames={modelNames}
          />
        ))}
      </ul>
      <RemovedLine names={marks.removedSubagents} />
      <Disclosure
        expanded={details}
        controls={listId}
        onToggle={() => setDetails((open) => !open)}
      >
        {t('details')}
      </Disclosure>
    </div>
  );
}

type SubagentItemProps = {
  subagent: Subagent;
  final: boolean;
  missing: readonly string[];
  details: boolean;
  mark: SubagentMark | null;
  modelNames?: ModelNames;
};

function SubagentItem({
  subagent,
  final,
  missing,
  details,
  mark,
  modelNames,
}: SubagentItemProps) {
  const t = useTranslations('formats');
  const tLibrary = useTranslations('library');
  const changedIn = (field: SubagentField): boolean =>
    mark?.fields.includes(field) === true;
  return (
    <li className="flex flex-col gap-1">
      <span className="flex min-w-0 items-center gap-1.5">
        <span
          className="min-w-0 truncate"
          title={`${subagent.name} — ${subagent.description}`}
        >
          <span className="font-medium">{subagent.name}</span>
          <span className="text-muted-foreground">
            {' '}
            — {subagent.description}
          </span>
        </span>
        {final && (
          <StateBadge variant="source">{tLibrary('team.final')}</StateBadge>
        )}
        {mark !== null && <ChangeBadge change={mark.change} />}
      </span>
      {details && (
        <dl className="border-border ml-1 flex flex-col gap-2 border-l pl-3">
          <DefinitionRow
            label={tLibrary('fields.model')}
            changed={changedIn('model')}
          >
            {formatRecordModel(t, subagent.model, modelNames)}
          </DefinitionRow>
          <DefinitionRow
            label={tLibrary('fields.servers')}
            changed={changedIn('servers')}
          >
            <Servers servers={subagent.servers} missing={missing} />
          </DefinitionRow>
          <CapabilitiesRow />
          <DefinitionRow
            label={tLibrary('team.maxRuns')}
            changed={changedIn('maxRuns')}
          >
            <span className="tabular-nums">
              {tLibrary('team.upTo', { count: subagent.maxRuns })}
            </span>
          </DefinitionRow>
          <DefinitionRow
            label={tLibrary('fields.prompt')}
            changed={changedIn('prompt')}
          >
            <DefinitionLongText text={subagent.prompt} collapsible />
          </DefinitionRow>
        </dl>
      )}
    </li>
  );
}

/**
 * Variant "Diagram" (definition-view.md, parts 1, 4, 7, 8, 14): the description without a label, the servers and,
 * for a deep agent, the team with each subagent's servers under it; labels above values, nothing truncated. No
 * instructions, models or details: those are on the record's card the panel links to.
 */
function SchemaRows({
  definition,
  missingRights,
}: Pick<DefinitionViewProps, 'missingRights'> & {
  definition: { readonly description: string } & Extract<
    ShownBody,
    { kind: 'agent' | 'deep_agent' }
  >;
}) {
  const tLibrary = useTranslations('library');
  const locale = useLocale();
  const subagents =
    definition.kind === 'deep_agent'
      ? [...definition.content.subagents].sort((a, b) =>
          a.name.localeCompare(b.name, locale),
        )
      : [];
  return (
    <div className="flex flex-col gap-2">
      <p className="text-foreground text-ui break-words whitespace-pre-wrap">
        {definition.description === '' ? '—' : definition.description}
      </p>
      <dl className="flex flex-col gap-2">
        <DefinitionRow label={tLibrary('fields.servers')} stacked>
          <Servers
            servers={definition.content.servers}
            missing={missingServers(missingRights, null)}
          />
        </DefinitionRow>
        {definition.kind === 'deep_agent' && (
          <DefinitionRow
            label={tLibrary('team.title', { count: subagents.length })}
            stacked
          >
            <ul
              aria-label={tLibrary('team.listLabel')}
              className="flex flex-col gap-1"
            >
              {subagents.map((subagent) => (
                <li key={subagent.name} className="flex flex-col">
                  <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                    <span className="min-w-0 break-words">
                      <span className="font-medium">{subagent.name}</span>
                      <span className="text-muted-foreground">
                        {' '}
                        — {subagent.description}
                      </span>
                    </span>
                    {subagent.name === definition.content.finalSubagent && (
                      <StateBadge variant="source">
                        {tLibrary('team.final')}
                      </StateBadge>
                    )}
                  </span>
                  <span className={cn(CAPTION, 'pl-3')}>
                    <Servers
                      servers={subagent.servers}
                      missing={missingServers(missingRights, subagent.name)}
                    />
                  </span>
                </li>
              ))}
            </ul>
          </DefinitionRow>
        )}
      </dl>
    </div>
  );
}

/**
 * The author's long text with their paragraphs and line breaks, as text. Collapsible — six lines
 * and "Show all", and no button when the text is shorter.
 */
export function DefinitionLongText({
  text,
  collapsible,
}: {
  text: string;
  collapsible: boolean;
}) {
  const textId = useId();
  const t = useTranslations('library.definition');
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!collapsible || element === null) return;
    setOverflows(element.scrollHeight > element.clientHeight);
  }, [collapsible, text]);

  const clamped = collapsible && !expanded;
  return (
    <div className="flex flex-col items-start gap-1">
      <p
        ref={ref}
        id={textId}
        className={cn(
          'text-foreground text-reading break-words whitespace-pre-wrap',
          clamped && 'line-clamp-6',
        )}
      >
        {text === '' ? '—' : text}
      </p>
      {collapsible && (overflows || expanded) && (
        <Disclosure
          expanded={expanded}
          controls={textId}
          onToggle={() => setExpanded((open) => !open)}
        >
          {t(expanded ? 'collapse' : 'expand')}
        </Disclosure>
      )}
    </div>
  );
}

type DisclosureProps = {
  expanded: boolean;
  controls: string;
  onToggle: () => void;
  children: ReactNode;
};

function Disclosure({
  expanded,
  controls,
  onToggle,
  children,
}: DisclosureProps) {
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-expanded={expanded}
      aria-controls={controls}
      onClick={onToggle}
    >
      <ChevronDown
        aria-hidden
        className={cn(
          'transition-transform duration-150',
          expanded && 'rotate-180',
        )}
      />
      {children}
    </Button>
  );
}

/** Servers of the agent or the deep agent itself (`subagent` `null`), or of one subagent, the viewer has no right to. */
function missingServers(
  missingRights: readonly MissingRight[],
  subagent: string | null,
): string[] {
  return missingRights
    .filter((right) => right.subagent === subagent)
    .flatMap((right) => right.servers);
}
