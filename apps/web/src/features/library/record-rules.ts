import {
  changedFields,
  type ChangedField,
  type RecordField,
} from '@overture-os/ui';
import {
  CHAT_BUILTIN_KEY,
  isTrainingBuiltin,
  type AgentBodyContent,
  nameWinner,
  pinnedRecordIds,
  type RecordDetail,
  type RecordAudience,
  type RecordKind,
  type RecordSummary,
  type RunOrigin,
  type SkillContent,
} from '@overture-os/contracts';
import type { LibraryTranslator } from '@/i18n/catalog';

/**
 * Rules of the web (design-web.md): pure decisions over data the caller has already
 * read. A live record is `undefined` while the library list is not read and `null` when the read list
 * has no such record; every rule below treats both as "no record".
 */
type LiveRecord<K extends keyof RecordSummary> =
  Pick<RecordSummary, K> | null | undefined;

/** The library, a plugin's own records and the panel's library list leave apps out: an app lives in "Space". */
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
  listDelegation: 'definition.capabilities',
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
