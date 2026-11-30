import {
  ALL_SERVERS,
  type MissingRight,
  type PluginComposition,
  type PluginContent,
  type PluginDraft,
  type RecordBody,
} from '@overture-os/contracts';
import { contentParts } from './record-content';

/**
 * What a plugin holds as its viewer may see it (plugins design-plugins.md, KD-4): pure, over
 * the plugin's records and versions already read.
 */

/** A record of the plugin in its active version; deleted ones too. */
export interface PluginRecordFact {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly deleted: boolean;
  readonly versionId: string;
  readonly version: number;
  readonly body: RecordBody;
}

/** A version the active release names. */
export interface ReleaseVersionFact {
  readonly id: string;
  readonly number: number;
  readonly body: RecordBody;
}

/** The reads a plugin's composition is made of. */
export interface PluginParts {
  /** The plugin's records by name, deleted ones too. */
  readonly records: readonly PluginRecordFact[];
  readonly releaseVersions: readonly ReleaseVersionFact[];
  /** The plugin's versions, newest first. */
  readonly versions: NonNullable<PluginComposition['versions']>;
}

/**
 * `release` — the records of the active release in the versions it names, as a recipient gets them; `draft` — the
 * lead's page: the records in their active versions with what differs from the release (KD-4).
 */
export type CompositionView = 'release' | 'draft';

interface ShownRecord {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly version: number;
  readonly draft: PluginDraft | null;
  readonly body: RecordBody;
}

function releasedVersionIds(release: PluginContent): Map<string, string> {
  return new Map(
    release.records.map((pair) => [pair.recordId, pair.versionId]),
  );
}

/**
 * The records the release names in its versions; a deleted record gives way to one not deleted of the same name
 * the release also names, as in the viewer's list (KD-3).
 */
function releaseRecords(
  release: PluginContent,
  parts: PluginParts,
): ShownRecord[] {
  const released = releasedVersionIds(release);
  const named = parts.records.flatMap((record) => {
    const versionId = released.get(record.id);
    if (versionId === undefined) return [];
    const version = parts.releaseVersions.find(
      (candidate) => candidate.id === versionId,
    );
    if (version === undefined)
      throw new Error(
        `version ${versionId} of a release of record ${record.id} is missing`,
      );
    return [{ record, version }];
  });
  const liveNames = new Set(
    named
      .filter(({ record }) => !record.deleted)
      .map(({ record }) => record.name.toLowerCase()),
  );
  return named
    .filter(
      ({ record }) =>
        !record.deleted || !liveNames.has(record.name.toLowerCase()),
    )
    .map(({ record, version }) => ({
      id: record.id,
      name: record.name,
      description: record.description,
      version: version.number,
      draft: null,
      body: version.body,
    }));
}

/** The records in their active versions: `changed`, `new`, `removed` against the release, else `null`. */
function draftRecords(
  release: PluginContent,
  parts: PluginParts,
): ShownRecord[] {
  const released = releasedVersionIds(release);
  return parts.records.flatMap((record) => {
    const versionId = released.get(record.id);
    if (record.deleted && versionId === undefined) return [];
    let draft: PluginDraft | null = null;
    if (record.deleted) draft = 'removed';
    else if (versionId === undefined) draft = 'new';
    else if (versionId !== record.versionId) draft = 'changed';
    return [
      {
        id: record.id,
        name: record.name,
        description: record.description,
        version: record.version,
        draft,
        body: record.body,
      },
    ];
  });
}

/** The servers the records need, with the names of those records, and the ones the lead added himself, by name. */
function compositionServers(
  shown: readonly ShownRecord[],
  manual: readonly string[],
): PluginComposition['servers'] {
  const byName = new Map<string, { records: string[]; manual: boolean }>(
    manual.map((server) => [server, { records: [], manual: true }]),
  );
  for (const record of shown) {
    const servers = new Set(
      contentParts(record.body).flatMap((part) => part.servers),
    );
    for (const server of servers) {
      if (server === ALL_SERVERS) continue;
      const entry = byName.get(server) ?? { records: [], manual: false };
      byName.set(server, {
        ...entry,
        records: [...entry.records, record.name],
      });
    }
  }
  return [...byName]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, entry]) => ({ name, ...entry }));
}

/** The composition of the plugin; `versions` only to the one who leads it. */
export function pluginComposition(input: {
  readonly release: PluginContent;
  readonly parts: PluginParts;
  readonly view: CompositionView;
  readonly leads: boolean;
}): PluginComposition {
  const shown =
    input.view === 'draft'
      ? draftRecords(input.release, input.parts)
      : releaseRecords(input.release, input.parts);
  return {
    records: shown.map((record) => ({
      id: record.id,
      kind: record.body.kind,
      name: record.name,
      description: record.description,
      version: record.version,
      draft: record.draft,
    })),
    servers: compositionServers(shown, input.release.servers),
    versions: input.leads ? [...input.parts.versions] : null,
  };
}

/**
 * The plugin's servers — those of the release's records and the ones added by hand — the viewer cannot use, as
 * one row without a subagent and a model (AC-19.3).
 */
export function pluginMissingRights(
  release: PluginContent,
  parts: PluginParts,
  usableServers: readonly string[],
): MissingRight[] {
  const usable = new Set(usableServers);
  const missing = compositionServers(
    releaseRecords(release, parts),
    release.servers,
  )
    .map((server) => server.name)
    .filter((server) => !usable.has(server));
  return missing.length > 0
    ? [{ subagent: null, servers: missing, model: null }]
    : [];
}
