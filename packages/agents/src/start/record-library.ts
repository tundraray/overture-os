import type {
  AgentVersion,
  BuiltinKey,
  RecordAuthor,
  RecordBody,
  RecordKind,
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
};

/** Answer of `resolve`: the header and the content of its active version. */
export type ResolvedRecord = Omit<RecordHeader, 'kind'> & RecordBody;
/** A resolved record that starts: an agent or a deep agent, never a skill. */
export type ResolvedAgent = Extract<ResolvedRecord, { kind: StartableKind }>;
/** A resolved skill: its header and the text of its active version (agent-guidance KD-6). */
export type ResolvedSkill = Extract<ResolvedRecord, { kind: 'skill' }>;

/**
 * The catalogue of agents and deep agents as the runtime sees it (data-model design-agents.md, the
 * `RecordLibrary` port; ADR-0016, ADR-0017). A read for a viewer is made on behalf of the employee who starts the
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
   * the ids come from the viewer's list (plugins design-skills.md, KD-2). An id of another kind gives nothing.
   */
  skills(versionIds: readonly string[]): Promise<SkillVersion[]>;
  /** Headers of every agent the viewer sees, by name, agents of one name earliest created first. */
  listVisible(viewerId: string): Promise<RecordHeader[]>;
  /**
   * A version by its id, read without a visibility check: the start checked it, and a version never
   * changes. A conversation's version always exists (its foreign key keeps it).
   */
  version(versionId: string): Promise<AgentVersion>;
}

/**
 * The skills of `skillIds` the viewer's list (`headers`, his `listVisible`) holds, in the order of `skillIds`,
 * each with the content of the version its header names, read in one `skills` call (plugins design-skills.md,
 * KD-1, KD-2): a skill missing from the list is left out.
 */
export async function listedSkills(
  library: Pick<RecordLibrary, 'skills'>,
  headers: readonly RecordHeader[],
  skillIds: readonly string[],
): Promise<ResolvedSkill[]> {
  if (skillIds.length === 0) return [];
  const listed = skillIds.flatMap(
    (id) =>
      headers.find((header) => header.id === id && header.kind === 'skill') ??
      [],
  );
  const versions = await library.skills(
    listed.map((header) => header.versionId),
  );
  return listed.flatMap((header) => {
    const version = versions.find(
      (candidate) => candidate.id === header.versionId,
    );
    return version === undefined
      ? []
      : [{ ...header, kind: 'skill' as const, content: version.content }];
  });
}
