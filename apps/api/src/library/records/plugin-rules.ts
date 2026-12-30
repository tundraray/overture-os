import type { PluginContent, RecordKind } from '@overture-os/contracts';
import type { LibraryActor } from '../library.types';

/**
 * Who leads a plugin, which records are whose, what a release holds and where the rollback of a plugin or an app
 * goes: pure rules over rows already read.
 */

interface OwnedRecord {
  readonly ownerId: string | null;
  readonly plugin: { readonly id: string } | null;
  readonly body: { readonly kind: RecordKind };
}

/**
 * The actor leads the plugin (KD-7): an administrator, or the plugin's owner with the right to lead plugins. A
 * record of a plugin is owned by the plugin's owner (KD-2), so the same rule answers for the plugin's records. Nobody
 * leads a shipped plugin, which has no owner: only a migration changes it.
 */
export function leadsPlugin(
  actor: LibraryActor,
  record: { readonly ownerId: string | null },
): boolean {
  return (
    record.ownerId !== null &&
    (actor.isAdmin || (actor.managePlugins && record.ownerId === actor.id))
  );
}

/** The record is a plugin or a record of one: its lead's actions go through the panel condition (KD-8). */
export function inPlugin(record: OwnedRecord): boolean {
  return record.body.kind === 'plugin' || record.plugin !== null;
}

/** The record is a plugin shipped with the product or a record of one: it has no owner and nobody changes it. */
export function isShipped(record: OwnedRecord): boolean {
  return record.ownerId === null && inPlugin(record);
}

/** The record is a system one, which administrators change: it has no owner and is of no plugin. */
export function isSystem(record: OwnedRecord): boolean {
  return record.ownerId === null && !inPlugin(record);
}

/** The viewer owns the record and it is no plugin's record: `mine` of a row (KD-2). */
export function isMine(record: OwnedRecord, viewerId: string): boolean {
  return record.ownerId === viewerId && record.plugin === null;
}

/** The viewer's own personal record — not a plugin, not in one: what the personal routes may change. */
export function isPersonalOf(record: OwnedRecord, viewerId: string): boolean {
  return isMine(record, viewerId) && record.body.kind !== 'plugin';
}

/** A record row of the plugin with its active version, as the repository reads it. */
interface MemberRow {
  readonly id: string;
  readonly pluginId: string | null;
  readonly deletedAt: Date | null;
  readonly versionId: string;
}

export type ReleaseDecision =
  | {
      readonly kind: 'release';
      readonly content: PluginContent;
      /** Records whose version the previous release did not name: the draft that went in. */
      readonly draftIncluded: number;
    }
  | {
      readonly kind: 'refused';
      readonly reason: 'server_not_allowed';
    };

/**
 * The content of a new release (KD-4): each record of the plugin not deleted in its active version, and the
 * servers the lead added, which must be in the registry. The pairs are built here, never taken from a body, and
 * checked before they are written: every record is a live record of this very plugin, every version is a version
 * of that record. A failed check is broken code or data, not a request — it throws. The bounds of the content
 * (at most 50 records) are the caller's to check against `PluginContentSchema`.
 */
export function decideRelease(input: {
  readonly pluginId: string;
  readonly members: readonly MemberRow[];
  /** The versions the live members are active in, with the record each belongs to. */
  readonly versions: readonly {
    readonly id: string;
    readonly agentId: string;
  }[];
  readonly servers: readonly string[];
  readonly registryServers: readonly string[];
  readonly previous: PluginContent;
}): ReleaseDecision {
  const registry = new Set(input.registryServers);
  if (input.servers.some((server) => !registry.has(server)))
    return { kind: 'refused', reason: 'server_not_allowed' };
  const records = input.members
    .filter((member) => member.deletedAt === null)
    .map((member) => {
      if (member.pluginId !== input.pluginId)
        throw new Error(
          `record ${member.id} is not of plugin ${input.pluginId}`,
        );
      const version = input.versions.find(
        (candidate) => candidate.id === member.versionId,
      );
      if (version?.agentId !== member.id)
        throw new Error(
          `version ${member.versionId} is not of record ${member.id}`,
        );
      return { recordId: member.id, versionId: member.versionId };
    });
  const content = { records, servers: [...input.servers] };
  const released = new Set(
    input.previous.records.map((pair) => pair.versionId),
  );
  return {
    kind: 'release',
    content,
    draftIncluded: records.filter((pair) => !released.has(pair.versionId))
      .length,
  };
}

/** The version a rollback activates: the highest number below the active one; `undefined` — the first is active. */
export function rollbackTarget<T extends { readonly number: number }>(
  versions: readonly T[],
  activeNumber: number,
): T | undefined {
  return versions
    .filter((version) => version.number < activeNumber)
    .reduce<T | undefined>(
      (best, version) =>
        best === undefined || version.number > best.number ? version : best,
      undefined,
    );
}
