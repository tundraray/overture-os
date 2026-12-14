import {
  CHAT_BUILTIN_KEY,
  isTrainingBuiltin,
  type AgentBodyContent,
  type DeepAgentBodyContent,
  nameWinner,
  pinnedRecordIds,
  type RecordBody,
  type RecordDetail,
  type RecordAudience,
  type RecordKind,
  type RecordSummary,
  type RunOrigin,
  type SkillContent,
  type Subagent,
} from '@overture-os/contracts';
import type { LibraryTranslator } from '@/i18n/catalog';

/**
 * Rules of the web (design-web.md): pure decisions over data the caller has already
 * read. A live record is `undefined` while the library list is not read and `null` when the read list
 * has no such record; every rule below treats both as "no record".
 */
type LiveRecord<K extends keyof RecordSummary> =
  Pick<RecordSummary, K> | null | undefined;

/** The library, a plugin's own records and the panel's library list leave apps out: an app lives in "My apps". */
export function shownInLibrary(record: Pick<RecordSummary, 'kind'>): boolean {
  return record.kind !== 'app';
}

/**
 * "Use in chat": a skill the viewer sees goes in as the message's chip whatever its auto-invocation; an agent only
 * when it is the viewer's or offered in chat; an app never — it is opened, not run.
 */
export function canUseInChat(
  record: Pick<
    RecordSummary,
    'kind' | 'builtinKey' | 'mine' | 'offerInChat' | 'missingRights'
  >,
): boolean {
  if (record.kind === 'skill') return true;
  if (record.kind === 'app') return false;
  if (
    record.builtinKey === CHAT_BUILTIN_KEY ||
    isTrainingBuiltin(record.builtinKey)
  )
    return false;
  if (!record.mine && !record.offerInChat) return false;
  return !record.missingRights.some(
    (right) => right.subagent === null && Boolean(right.model),
  );
}

/**
 * The record has holders besides its owner (deep-agents KD-9): the chat does not change it, so "Refine in chat" waits
 * until its owner closes access.
 */
export function hasHolders(audience: RecordAudience): boolean {
  return (
    audience.everyone === true ||
    audience.roles.length > 0 ||
    (audience.users?.length ?? 0) > 0
  );
}

/**
 * Where a colleague's own record opened to the viewer comes from (deep-agents DA-15): `role` — a role of the viewer
 * it is opened to, `null` — the viewer by name or everyone. `null` overall — not such a record: one's own, a
 * plugin or a plugin's record, a system record.
 */
export function sharedWithViewer(
  record: Pick<
    RecordSummary,
    'kind' | 'mine' | 'author' | 'plugin' | 'audience'
  >,
): { role: string | null } | null {
  if (
    record.mine ||
    record.author === null ||
    record.plugin !== null ||
    record.kind === 'plugin'
  )
    return null;
  // A holder reads only the roles they are a member of.
  const role = record.audience.roles.find((item) => item.member);
  return { role: role?.name ?? null };
}

/** "Changed after the run" (AC-28.1): `live` is the record `origin.recordId` in the library list. */
export function changedAfterRun(
  origin: Pick<RunOrigin, 'version'>,
  live: LiveRecord<'version'>,
): boolean {
  return live != null && live.version > origin.version;
}

/** What the recipient's note names (plugins MC-22): the plugin and the colleague who leads it. */
export type RecipientNote = { plugin: string; lead: string };

/**
 * The note to the recipient (plugins AC-25.2) on a plugin, or a plugin's record, that the viewer does not lead (no
 * `canEdit`) and that is in the live list. The lead is the author; an owner whose right to lead plugins was taken
 * reads it as a recipient.
 */
export function recipientNote(
  live: LiveRecord<'kind' | 'name' | 'canEdit' | 'author' | 'plugin'>,
): RecipientNote | null {
  if (live == null || live.canEdit || live.author === null) return null;
  const plugin = live.kind === 'plugin' ? live.name : live.plugin?.name;
  return plugin === undefined ? null : { plugin, lead: live.author.name };
}

/**
 * Title of a deep agent's brief card (MC-22): "Brief · {name}" by the name the call gives (data-model
 * design-agents.md, KD-5) — a temporary deep agent has no record, yet its name is the run's — or "Brief"
 * without one.
 */
export function briefTitleName(
  t: LibraryTranslator,
  deepAgentName: string | null | undefined,
): string {
  return deepAgentName
    ? t('brief.titleNamed', { name: deepAgentName })
    : t('brief.title');
}

/**
 * The record a start call names (data-model design-agents.md, KD-5): the winner of the name among the records
 * of `kind` in the library list, by the backend's own rule (`nameWinner`). `null` — none (the call starts a
 * temporary agent, which has no record); `undefined` — the list is not read yet.
 */
export function recordNamed(
  records: ReadonlyMap<string, RecordSummary> | null,
  kind: RecordKind,
  name: string,
): RecordSummary | null | undefined {
  if (records === null) return undefined;
  return nameWinner(records.values(), kind, name);
}

/**
 * The fields of a definition (MC-7, MC-12, MC-27): an agent's form fields, and a deep agent's "Who writes the answer".
 * The editor, the conflict block (MC-10) and the "Edit" card (MC-24) name changed fields by them. The platform
 * tools of an agent have no field.
 */
export type RecordField =
  | 'name'
  | 'description'
  | 'prompt'
  | 'servers'
  | 'model'
  | 'maxTurns'
  | 'agents'
  | 'skills'
  | 'parts'
  | 'scripts'
  | 'offerInChat'
  | 'finalSubagent';

/** The fields of one subagent of a deep agent. */
export type SubagentField =
  'description' | 'prompt' | 'servers' | 'model' | 'maxTurns' | 'maxRuns';

/**
 * A changed field; a list field (servers, startable agents) names the entries the change removed. A subagent
 * is one unit, known by its name: changed (with its changed fields), new, or removed.
 */
export type ChangedField =
  | { field: RecordField; removed?: readonly string[] }
  | {
      field: 'subagent';
      subagent: string;
      change: 'changed';
      fields: readonly SubagentField[];
    }
  | { field: 'subagent'; subagent: string; change: 'new' | 'removed' };

const FIELD_LABEL = {
  name: 'fields.name',
  description: 'fields.description',
  prompt: 'fields.prompt',
  servers: 'fields.servers',
  model: 'fields.model',
  maxTurns: 'fields.maxTurns',
  agents: 'fields.agents',
  skills: 'fields.skills',
  parts: 'fields.parts',
  scripts: 'fields.scripts',
  offerInChat: 'fields.offerInChat',
  finalSubagent: 'definition.finalSubagent',
} as const satisfies Record<RecordField, string>;

/** The label a changed field is named by; a subagent by its name. */
export function changedFieldLabel(
  t: LibraryTranslator,
  changed: ChangedField,
): string {
  return changed.field === 'subagent'
    ? changed.subagent
    : t(FIELD_LABEL[changed.field]);
}

/**
 * A record's definition: the editor's agent, or either kind on a record card. An agent's skills are record ids, as a
 * save sends them; a read version's pairs become ids by `pinnedRecordIds`.
 */
export type RecordDefinition = {
  readonly name: string;
  readonly description: string;
} & (
  | { readonly kind: 'agent'; readonly content: AgentBodyContent }
  | { readonly kind: 'deep_agent'; readonly content: DeepAgentBodyContent }
  | Exclude<RecordBody, { kind: 'agent' | 'deep_agent' }>
);

/** An agent's definition as the editor's form holds it; a deep agent has no form (UXRD KD-1). */
export type AgentDefinition = {
  readonly name: string;
  readonly description: string;
  readonly kind: 'agent';
  readonly content: AgentBodyContent;
};

/**
 * A skill's definition as the editor's form holds it: its auto-invocation is a field of the form and is saved
 * with it (plugins KD-3).
 */
export type SkillDefinition = {
  readonly name: string;
  readonly description: string;
  readonly kind: 'skill';
  readonly content: SkillContent;
  readonly offerInChat: boolean;
};

/** What the record editor's form holds: an agent or a skill. */
export type EditorDefinition = AgentDefinition | SkillDefinition;

/** A saved record a library page shows; a plugin and an app have pages of their own. */
export type ShownRecord = Exclude<RecordDetail, { kind: 'plugin' | 'app' }>;

/** A saved agent record. */
export type AgentRecord = Extract<RecordDetail, { kind: 'agent' }>;

/** A saved record the editor opens: an agent or a skill. */
export type EditorRecord = Extract<RecordDetail, { kind: 'agent' | 'skill' }>;

/** Only the definition of a saved record, as the form holds it. */
export function definitionOf(record: EditorRecord): EditorDefinition {
  const { name, description } = record;
  return record.kind === 'agent'
    ? {
        name,
        description,
        kind: 'agent',
        content: {
          ...record.content,
          skills: pinnedRecordIds(record.content.skills),
        },
      }
    : {
        name,
        description,
        kind: 'skill',
        content: record.content,
        offerInChat: record.offerInChat,
      };
}

/** What differs between two forms of the editor: the definition's fields and a skill's auto-invocation. */
export function editorChanges(
  before: EditorDefinition,
  after: EditorDefinition,
): ChangedField[] {
  const changed = changedFields(before, after);
  if (
    before.kind === 'skill' &&
    after.kind === 'skill' &&
    before.offerInChat !== after.offerInChat
  )
    changed.push({ field: 'offerInChat' });
  return changed;
}

/**
 * What differs between two definitions of one kind, in definition order; equal definitions give an empty list.
 * Definitions of different kinds never meet: a record never changes its kind.
 */
export function changedFields(
  before: RecordDefinition,
  after: RecordDefinition,
): ChangedField[] {
  const changed: ChangedField[] = [];
  if (before.name !== after.name) changed.push({ field: 'name' });
  if (before.description !== after.description)
    changed.push({ field: 'description' });
  if (before.kind === 'agent' && after.kind === 'agent')
    changed.push(...agentChanges(before.content, after.content));
  if (before.kind === 'deep_agent' && after.kind === 'deep_agent') {
    changed.push(...deepAgentChanges(before.content, after.content));
  }
  if (before.kind === 'skill' && after.kind === 'skill')
    changed.push(...skillChanges(before.content, after.content));
  return changed;
}

function agentChanges(
  previous: AgentBodyContent,
  next: AgentBodyContent,
): ChangedField[] {
  return [
    ...scalarChanges([['prompt', previous.prompt === next.prompt]]),
    ...listChange('servers', previous.servers, next.servers),
    ...listChange('skills', previous.skills, next.skills),
    ...scalarChanges([
      ['model', previous.model === next.model],
      ['maxTurns', previous.maxTurns === next.maxTurns],
    ]),
    ...listChange('agents', previous.agents, next.agents),
  ];
}

function skillChanges(
  previous: SkillContent,
  next: SkillContent,
): ChangedField[] {
  return scalarChanges([
    ['prompt', previous.text === next.text],
    ['parts', sameJson(previous.parts, next.parts)],
    ['scripts', sameJson(previous.scripts, next.scripts)],
  ]);
}

/** Parts and scripts are plain data in a fixed order: equal when they serialise alike. */
const sameJson = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

function deepAgentChanges(
  previous: DeepAgentBodyContent,
  next: DeepAgentBodyContent,
): ChangedField[] {
  const before = new Map(
    previous.subagents.map((subagent) => [subagent.name, subagent]),
  );
  const after = new Set(next.subagents.map((subagent) => subagent.name));
  const subagents: ChangedField[] = [];
  for (const subagent of next.subagents) {
    const old = before.get(subagent.name);
    if (old === undefined) {
      subagents.push({
        field: 'subagent',
        subagent: subagent.name,
        change: 'new',
      });
      continue;
    }
    const fields = subagentChanges(old, subagent);
    if (fields.length > 0)
      subagents.push({
        field: 'subagent',
        subagent: subagent.name,
        change: 'changed',
        fields,
      });
  }
  for (const subagent of previous.subagents) {
    if (!after.has(subagent.name))
      subagents.push({
        field: 'subagent',
        subagent: subagent.name,
        change: 'removed',
      });
  }
  return [
    ...scalarChanges([['prompt', previous.prompt === next.prompt]]),
    ...listChange('servers', previous.servers, next.servers),
    ...listChange('skills', previous.skills, next.skills),
    ...subagents,
    ...scalarChanges([
      ['finalSubagent', previous.finalSubagent === next.finalSubagent],
      ['model', previous.model === next.model],
      ['maxTurns', previous.maxTurns === next.maxTurns],
    ]),
  ];
}

function subagentChanges(previous: Subagent, next: Subagent): SubagentField[] {
  const checks: [SubagentField, boolean][] = [
    ['description', previous.description === next.description],
    ['prompt', previous.prompt === next.prompt],
    ['servers', sameSet(previous.servers, next.servers)],
    ['model', previous.model === next.model],
    ['maxTurns', previous.maxTurns === next.maxTurns],
    ['maxRuns', previous.maxRuns === next.maxRuns],
  ];
  return checks.filter(([, same]) => !same).map(([field]) => field);
}

function scalarChanges(checks: [RecordField, boolean][]): ChangedField[] {
  return checks.filter(([, same]) => !same).map(([field]) => ({ field }));
}

/** A list field that differs, with the entries it lost; the order they were ticked in is no change. */
function listChange(
  field: RecordField,
  previous: readonly string[],
  next: readonly string[],
): ChangedField[] {
  if (sameSet(previous, next)) return [];
  const removed = previous.filter((value) => !next.includes(value));
  return [removed.length > 0 ? { field, removed } : { field }];
}

/** Server and agent lists are choices, not sequences: the order they were ticked in is no change. */
function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  return left.size === new Set(b).size && b.every((value) => left.has(value));
}
