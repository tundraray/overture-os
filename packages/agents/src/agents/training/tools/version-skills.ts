import {
  SkillContentSchema,
  type DeepAgentContent,
  type VersionSkill,
} from '@overture-os/contracts';
import type { AgentVersionRow } from '@overture-os/db';

import { ownerReads, type RecordHeader } from '../../../start';

/** The skill versions the pairs of these contents pin, for one read of them all. */
export function pinnedVersionIds(
  contents: readonly DeepAgentContent[],
): string[] {
  return contents.flatMap((content) =>
    content.skills.map((pin) => pin.versionId),
  );
}

/** Who reads a training's versions — its starter with his list (`listVisible`) — and the training. */
export type TrainingReader = {
  readonly trainingId: string;
  readonly ownerId: string;
  readonly headers: readonly RecordHeader[];
};

/** `new` — a record the training created or no one switched on yet; `version` — the training's version of another. */
function draftOf(
  row: AgentVersionRow,
  trainingId: string,
): VersionSkill['draft'] {
  if (row.recordTrainingId === trainingId || row.activeVersionId === null) {
    return 'new';
  }

  return row.trainingId === trainingId ? 'version' : null;
}

/**
 * A version's preloaded skills by its pairs, in order, from the read skill versions, as the training's starter reads
 * them: a pair whose version is gone, or whose skill he does not read, is left out. A skill version the training wrote
 * is `new` on a record the training created, `version` on an existing one.
 */
export function versionSkills(
  content: DeepAgentContent,
  skillRows: readonly AgentVersionRow[],
  reader: TrainingReader,
): VersionSkill[] {
  const reads = ownerReads(reader.headers, reader.ownerId);

  return content.skills.flatMap((pin): VersionSkill[] => {
    const row = skillRows.find((candidate) => candidate.id === pin.versionId);
    if (row === undefined) return [];

    const readable = reads({
      recordId: row.agentId,
      draft: row.activeVersionId === null,
      ownerId: row.ownerId,
    });

    if (!readable) return [];

    return [
      {
        recordId: pin.recordId,
        name: row.name,
        version: row.number,
        draft: draftOf(row, reader.trainingId),
        content: SkillContentSchema.parse(row.content),
      },
    ];
  });
}

/** What a version did to the skills of its base: the names it attached and removed, and the skills it drafted. */
export function skillChanges(
  base: readonly VersionSkill[],
  version: readonly VersionSkill[],
) {
  const baseIds = new Set(base.map((skill) => skill.recordId));
  const versionIds = new Set(version.map((skill) => skill.recordId));
  return {
    attached: version
      .filter((skill) => !baseIds.has(skill.recordId))
      .map((skill) => skill.name),
    removed: base
      .filter((skill) => !versionIds.has(skill.recordId))
      .map((skill) => skill.name),
    drafts: version.flatMap(({ name, draft, content }) =>
      draft === null ? [] : [{ name, draft, ...content }],
    ),
  };
}
