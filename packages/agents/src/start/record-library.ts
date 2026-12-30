import type {
  AgentVersion,
  BuiltinKey,
  PluginAction,
  PluginKey,
  RecordAuthor,
  RecordBody,
  RecordKind,
  RecordPin,
  SkillVersion,
  StartableKind,
} from '@overture-os/contracts';

/**
 * Row of `listVisible(viewerId)`; `version` and `versionId` — the number and the id of the active version;
 * `shared` — the record has at least one holder. `listVisible` lists them by name without case, agents of
 * one name earliest created first (the name winner of KD-5 takes the first of several colleagues' agents).
 */
export type RecordHeader = {
  id: string;
  kind: RecordKind;
  name: string;
  description: string;
  version: number;
  versionId: string;
  builtinKey: string | null;
  author: RecordAuthor | null;
  mine: boolean;
  shared: boolean;
  offerInChat: boolean;
  /** The shipped plugin an app belongs to and the actions the app declares; absent on every other record. */
  pluginActions?: {
    key: PluginKey;
    pluginName: string;
    actions: readonly PluginAction[];
  };
};

/**
 * A skill the viewer may preload into an agent by the editor's rule, with the id of the version a new pair
 * would pin: a row of his list, or, for a plugin's agent, the active version of the plugin's or a built-in skill.
 */
export type AttachableSkill = {
  recordId: string;
  name: string;
  versionId: string;
};

/** What the user may call the agent of a shipped CLI plugin: its own name, or `plugin:name` as his list shows it. */
export interface CliAgentNames {
  readonly plain: string;
  readonly listed: string;
}

/** Answer of `resolve`: the header and the content of its active version. */
export type ResolvedRecord = Omit<RecordHeader, 'kind'> & RecordBody;
/** A resolved record that starts: an agent or a deep agent, never a skill. */
export type ResolvedAgent = Extract<ResolvedRecord, { kind: StartableKind }>;

/**
 * The catalogue of agents and deep agents as the runtime sees it (data-model design-agents.md, the
 * `RecordLibrary` port; ADR-0016, ADR-0017). A read for a viewer is made on behalf of the user who starts the
 * run, so the agent's author does not decide the start: an agent the viewer may not see, a deleted and an
 * unknown one all answer `null`. Each answer carries the id and the number of the agent's active version.
 * `apps/api` implements it with `LibraryService`; the tests use `createLibraryDouble`.
 */
export interface RecordLibrary {
  /**
   * The record by its id, with its active version: a restart, a message's chip, a record's mark, its memory.
   * A skill comes back too; every start path answers it as a missing record (agent-guidance KD-5).
   */
  resolve(viewerId: string, recordId: string): Promise<ResolvedRecord | null>;
  /** The default agent with this key and its active version: it exists always, read without a visibility check. */
  resolveBuiltin(builtinKey: BuiltinKey): Promise<ResolvedAgent>;
  /**
   * The skill versions with these ids, in the order of `versionIds`, in one read without a visibility check:
   * the caller checks the pairs against its own list. An id of another kind gives nothing.
   */
  skills(versionIds: readonly string[]): Promise<SkillVersion[]>;
  /** The skills the viewer may preload into this agent: the same answer the editor's save refuses by. */
  attachableSkills(
    viewerId: string,
    agentId: string,
  ): Promise<AttachableSkill[]>;
  /** Headers of every agent the viewer sees, by name, agents of one name earliest created first. */
  listVisible(viewerId: string): Promise<RecordHeader[]>;
  /** The names of the shipped agents that work in a CLI on the user's computer, whether or not anyone turned them on. */
  cliAgentNames(): Promise<CliAgentNames[]>;
  /**
   * A version by its id, read without a visibility check: the start checked it, and a version never
   * changes. A conversation's version always exists (its foreign key keeps it).
   */
  version(versionId: string): Promise<AgentVersion>;
}

/** A pair a reader left out: its version is gone (`missing`), or its record is not the reader's to see. */
export type SkippedPin = RecordPin & {
  readonly reason: 'missing' | 'not_listed';
};

/** The skills a reader loads by pairs: those kept, in the order of the pairs, and the pairs left out. */
export interface PinnedSkills {
  readonly kept: readonly SkillVersion[];
  readonly skipped: readonly SkippedPin[];
}

/**
 * Whether the owner may read a pinned skill: his list (`headers`, his `listVisible`) holds it, or its record is his
 * draft — no list holds a draft.
 */
export function ownerReads(
  headers: readonly RecordHeader[],
  ownerId: string,
): (skill: Pick<SkillVersion, 'recordId' | 'draft' | 'ownerId'>) => boolean {
  const listed = new Set(
    headers.flatMap((header) => (header.kind === 'skill' ? [header.id] : [])),
  );
  return (skill) =>
    listed.has(skill.recordId) || (skill.draft && skill.ownerId === ownerId);
}

/**
 * The versions the pairs name, read in one `skills` call: a pair stays while the owner reads its skill
 * (`ownerReads`). Every other pair, and one whose version is gone, is left out.
 */
export async function pinnedSkills(
  library: Pick<RecordLibrary, 'skills'>,
  headers: readonly RecordHeader[],
  pins: readonly RecordPin[],
  ownerId: string,
): Promise<PinnedSkills> {
  if (pins.length === 0) return { kept: [], skipped: [] };
  const versions = await library.skills(pins.map((pin) => pin.versionId));
  const kept = versions.filter(ownerReads(headers, ownerId));
  const keptIds = new Set(kept.map((version) => version.id));
  const foundIds = new Set(versions.map((version) => version.id));
  return {
    kept,
    skipped: pins.flatMap((pin) => {
      if (keptIds.has(pin.versionId)) return [];
      const reason = foundIds.has(pin.versionId) ? 'not_listed' : 'missing';
      return [{ ...pin, reason }];
    }),
  };
}
