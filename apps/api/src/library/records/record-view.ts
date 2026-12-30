import { type RecordHeader, type ResolvedRecord } from '@overture-os/agents';
import {
  ALL_SERVERS,
  contentParts,
  isStartable,
  type ConnectedSkill,
  type MissingRight,
  type RecordAudience,
  type RecordBody,
  type RecordDetail,
  type RecordSummary,
} from '@overture-os/contracts';

import type { LibraryRecord } from '../library.types';

import {
  pluginComposition,
  pluginMissingRights,
  type CompositionView,
  type PluginParts,
} from './plugin-composition';
import {
  inPlugin,
  isMine,
  isPersonalOf,
  isShipped,
  isSystem,
  leadsPlugin,
} from './plugin-rules';

/**
 * How a stored record is shown (design-library.md, `RecordSummary`, `RecordDetail`,
 * KD-7): the answer of each route and operation, and the sample of an audit event.
 */

/** Who looks and with what rights; read once per operation. */
export interface ViewContext {
  readonly viewerId: string;
  readonly isAdmin: boolean;
  /** The right to lead plugins (plugins KD-7). */
  readonly managePlugins: boolean;
  /** Roles the viewer is in now. */
  readonly roleIds: readonly string[];
  /** `panel` — a route of the admin panel, which shows the whole audience of every record it lists. */
  readonly scope: 'user' | 'panel';
  /** Servers usable to the viewer. */
  readonly usableServers: readonly string[];
  /** Models allowed to the viewer. */
  readonly allowedModels: readonly string[];
}

type ViewFields = Omit<RecordSummary, 'kind'>;

/** `plugin` — the reads of a plugin's composition; `null` for a record of another kind. */
export function recordSummary(
  record: LibraryRecord,
  context: ViewContext,
  plugin: PluginParts | null,
): RecordSummary {
  return {
    ...viewFields(record, context, plugin, 'release'),
    kind: record.body.kind,
  };
}

/**
 * `connectedSkills` — the skills of an agent's list as its page names them; a skill and a plugin have none. The
 * one who leads a plugin gets its draft on its page (plugins KD-4).
 */
export function recordDetail(
  record: LibraryRecord,
  context: ViewContext,
  connectedSkills: ConnectedSkill[],
  plugin: PluginParts | null,
): RecordDetail {
  const fields = viewFields(record, context, plugin, 'draft');
  const body = shownBody(record);
  return isStartable(body)
    ? { ...fields, ...body, connectedSkills }
    : { ...fields, ...body };
}

/**
 * The content of a record as any reader gets it: an app of a shipped plugin without its functions, whose code only the
 * server's runner reads.
 */
export function shownBody(record: LibraryRecord): RecordBody {
  const { body } = record;
  return body.kind === 'app' && isShipped(record)
    ? { kind: 'app', content: { ...body.content, functions: [] } }
    : body;
}

/** The record has at least one holder: `shared` of a header. */
export function hasHolders({
  holders,
}: Pick<LibraryRecord, 'holders'>): boolean {
  return (
    holders.everyone || holders.roles.length > 0 || holders.users.length > 0
  );
}

/** The name a list gives a plugin's record, `plugin:name` (plugins KD-3); any other record keeps its own. */
export function listedName(record: {
  readonly name: string;
  readonly plugin: { readonly name: string } | null;
}): string {
  return record.plugin === null
    ? record.name
    : `${record.plugin.name}:${record.name}`;
}

/** The viewer leads the plugin the record is or belongs to (KD-7). */
function leads(record: LibraryRecord, context: ViewContext): boolean {
  return (
    inPlugin(record) &&
    leadsPlugin(
      {
        id: context.viewerId,
        isAdmin: context.isAdmin,
        managePlugins: context.managePlugins,
      },
      record,
    )
  );
}

/**
 * A row of `listVisible`: no content but the actions of a shipped plugin's app; `shared` — the record has at least one
 * holder.
 */
export function recordHeader(
  record: LibraryRecord,
  viewerId: string,
): RecordHeader {
  return { ...headerFields(record, viewerId), kind: record.body.kind };
}

/**
 * The answer of `resolve` and `resolveBuiltin`: the header with the content of its kind; `viewerId` `null` —
 * read for nobody (a default agent).
 */
export function resolvedRecord(
  record: LibraryRecord,
  viewerId: string | null,
): ResolvedRecord {
  return { ...headerFields(record, viewerId), ...record.body };
}

/**
 * The before or after sample of an audit event (KD-7): kind, name, owner, version, the switch, the holders by
 * id and what the action adds — for a copy the original's id, for an enablement its new value. Never the
 * description or the content.
 */
export function auditSample(
  record: LibraryRecord,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    kind: record.body.kind,
    name: record.name,
    ownerId: record.ownerId,
    version: record.version,
    offerInChat: record.offerInChat,
    everyone: record.holders.everyone,
    roleIds: record.holders.roles.map((role) => role.id),
    userIds: record.holders.users.map((user) => user.id),
    ...extra,
  };
}

function headerFields(
  record: LibraryRecord,
  viewerId: string | null,
): Omit<RecordHeader, 'kind'> {
  const { body, plugin } = record;
  return {
    id: record.id,
    name: listedName(record),
    description: record.description,
    version: record.version,
    versionId: record.versionId,
    builtinKey: record.builtinKey,
    author: record.author,
    mine: viewerId !== null && isMine(record, viewerId),
    shared: hasHolders(record),
    offerInChat: record.offerInChat,
    ...(body.kind === 'app' && plugin !== null && plugin.key !== null
      ? {
          pluginActions: {
            key: plugin.key,
            pluginName: plugin.name,
            actions: body.content.actions,
          },
        }
      : {}),
  };
}

/**
 * The fields of a row and a page (plugins design-plugins.md): the one who leads a plugin
 * sees its records under their own names, anyone else under `plugin:name`. `view` — what the one who leads a plugin
 * gets of its composition; anyone else gets the release.
 */
function viewFields(
  record: LibraryRecord,
  context: ViewContext,
  plugin: PluginParts | null,
  view: CompositionView,
): ViewFields {
  const leader = leads(record, context);
  const personal = isPersonalOf(record, context.viewerId);
  const system = context.isAdmin && isSystem(record);
  const canEdit = personal || leader || system;
  return {
    id: record.id,
    name: leader ? record.name : listedName(record),
    description: record.description,
    version: record.version,
    updatedAt: record.updatedAt.toISOString(),
    offerInChat: record.offerInChat,
    builtinKey: record.builtinKey,
    mine: isMine(record, context.viewerId),
    author: record.author,
    audience: audienceOf(record, context, canEdit),
    plugin: record.plugin,
    ...pluginFields(record, context, plugin, leader ? view : 'release'),
    canEdit,
    canShare: personal || (leader && record.body.kind === 'plugin'),
    canDelete:
      personal ||
      leader ||
      (system && context.scope === 'panel' && record.builtinKey === null),
  };
}

/** `enabled`, `composition` and `missingRights`: a plugin's from its composition, any other record's from its content. */
function pluginFields(
  record: LibraryRecord,
  context: ViewContext,
  plugin: PluginParts | null,
  view: CompositionView,
): Pick<ViewFields, 'enabled' | 'composition' | 'missingRights'> {
  if (record.body.kind !== 'plugin')
    return {
      enabled: null,
      composition: null,
      missingRights: missingRights(record.body, context),
    };
  if (plugin === null)
    throw new Error(`plugin ${record.id} is shown without its composition`);
  const release = record.body.content;
  return {
    // Read through the panel condition only by an administrator it is not listed for: not on for him.
    enabled: record.enabled ?? false,
    composition: pluginComposition({
      release,
      parts: plugin,
      view,
      leads: leads(record, context),
    }),
    missingRights: pluginMissingRights(release, plugin, context.usableServers),
  };
}

/**
 * Whoever may change the record and the panel see the audience whole; anyone else only the roles they are in,
 * without `everyone` and `users` (a plugin's holder: plugins design-plugins.md).
 */
function audienceOf(
  record: LibraryRecord,
  context: ViewContext,
  canEdit: boolean,
): RecordAudience {
  const viewerRoles = new Set(context.roleIds);
  const roles = record.holders.roles.map((role) => ({
    ...role,
    member: viewerRoles.has(role.id),
  }));
  const whole = canEdit || context.scope === 'panel';
  if (!whole) return { roles: roles.filter((role) => role.member) };
  return {
    everyone: record.holders.everyone,
    roles,
    users: [...record.holders.users],
  };
}

/** What the viewer lacks to run the record, part by part; "all systems" lack nothing. */
function missingRights(body: RecordBody, context: ViewContext): MissingRight[] {
  const usable = new Set(context.usableServers);
  const allowed = new Set(context.allowedModels);
  return contentParts(body).flatMap((part) => {
    const servers = part.servers.filter(
      (server) => server !== ALL_SERVERS && !usable.has(server),
    );
    // A `null` model lacks nothing here: the start checks the default chat model (KD-5).
    const model =
      part.model === null || allowed.has(part.model) ? null : part.model;
    return servers.length > 0 || model !== null
      ? [{ subagent: part.subagent, servers, model }]
      : [];
  });
}
