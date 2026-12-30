import {
  AgentContentSchema,
  AppContentSchema,
  DeepAgentContentSchema,
  PluginContentSchema,
  type PluginKey,
  PluginKeySchema,
  RecordKindSchema,
  type RecordBody,
  SkillContentSchema,
} from '@overture-os/contracts';
import type { AgentRecordRow, AgentShareRow } from '@overture-os/db';

/**
 * The rows of `agents` with their active versions and of `agent_shares` as the library's services read
 * them: the kind and the content checked by the kind's schema, the holder rows folded into one audience. Authors and
 * holders come by id: their names live in `identity` and are added by `LibraryRecords`.
 */

/** The audience of a record as stored: "everyone", roles and users, each in the order of its row's id. */
interface StoredHolders {
  readonly everyone: boolean;
  readonly roleIds: readonly string[];
  readonly userIds: readonly string[];
}

/** A stored record with its audience. */
export interface StoredRecord {
  readonly id: string;
  /** `null` — a system record, a shipped plugin or a record of one. */
  readonly ownerId: string | null;
  readonly name: string;
  readonly description: string;
  readonly offerInChat: boolean;
  readonly builtinKey: string | null;
  /** The id and the number of the active version. */
  readonly versionId: string;
  readonly version: number;
  readonly updatedAt: Date;
  readonly body: RecordBody;
  readonly holders: StoredHolders;
  /** The plugin the record belongs to, with its key when it is a shipped one; `null` — none (plugins KD-2). */
  readonly plugin: {
    readonly id: string;
    readonly name: string;
    readonly key: PluginKey | null;
  } | null;
  /** On a plugin read from the viewer's list, whether he turned it on; `null` otherwise (KD-5). */
  readonly enabled: boolean | null;
}

const NO_HOLDERS: StoredHolders = { everyone: false, roleIds: [], userIds: [] };

/** The kind and the content of a stored row, checked by the kind's schema. */
export function recordBody(kind: string, content: unknown): RecordBody {
  switch (RecordKindSchema.parse(kind)) {
    case 'agent':
      return { kind: 'agent', content: AgentContentSchema.parse(content) };
    case 'deep_agent':
      return {
        kind: 'deep_agent',
        content: DeepAgentContentSchema.parse(content),
      };
    case 'skill':
      return { kind: 'skill', content: SkillContentSchema.parse(content) };
    case 'plugin':
      return { kind: 'plugin', content: PluginContentSchema.parse(content) };
    case 'app':
      return { kind: 'app', content: AppContentSchema.parse(content) };
  }
}

/** The holders of the records, by record id; roles and users each in the order the holder rows came in. */
function holdersByRecord(
  shares: readonly AgentShareRow[],
): Map<string, StoredHolders> {
  const result = new Map<string, StoredHolders>();
  for (const row of shares) {
    const current = result.get(row.agentId) ?? NO_HOLDERS;
    result.set(row.agentId, {
      everyone: current.everyone || row.everyone,
      roleIds:
        row.roleId === null
          ? current.roleIds
          : [...current.roleIds, row.roleId],
      userIds:
        row.userId === null
          ? current.userIds
          : [...current.userIds, row.userId],
    });
  }
  return result;
}

/** The record rows with their holder rows as stored records; the order of the records stays. */
export function toStoredRecords(
  rows: readonly (AgentRecordRow & { readonly enabled?: boolean | null })[],
  shares: readonly AgentShareRow[],
): StoredRecord[] {
  const holders = holdersByRecord(shares);
  return rows.map((record) => ({
    id: record.id,
    ownerId: record.ownerId,
    name: record.name,
    description: record.description,
    offerInChat: record.offerInChat,
    builtinKey: record.builtinKey,
    versionId: record.versionId,
    version: record.version,
    updatedAt: record.updatedAt,
    body: recordBody(record.kind, record.content),
    holders: holders.get(record.id) ?? NO_HOLDERS,
    plugin:
      record.pluginId === null || record.pluginName === null
        ? null
        : {
            id: record.pluginId,
            name: record.pluginName,
            key: PluginKeySchema.nullable().parse(record.pluginKey),
          },
    enabled: record.enabled ?? null,
  }));
}
