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

/**
 * A version's preloaded skills by its pairs, in order, from the read skill versions, as the training's starter reads
 * them: a pair whose version is gone, or whose skill he does not read, is left out. A skill version the training wrote
 * carries its content and is `new` on a record the training created, `version` on an existing one; a `version` also
 * carries the content of the version of the same skill the compared content pins (`base`), or `null`.
 */
export function versionSkills(
  content: DeepAgentContent,
  base: DeepAgentContent | null,
  skillRows: readonly AgentVersionRow[],
  reader: TrainingReader,
): VersionSkill[] {
  const reads = ownerReads(reader.headers, reader.ownerId);

  const rowOf = (versionId: string) =>
    skillRows.find((candidate) => candidate.id === versionId);

  return content.skills.flatMap((pin): VersionSkill[] => {
    const row = rowOf(pin.versionId);
    if (row === undefined) return [];

    const readable = reads({
      recordId: row.agentId,
      draft: row.activeVersionId === null,
      ownerId: row.ownerId,
    });

    if (!readable) return [];

    const fields = {
      recordId: pin.recordId,
      name: row.name,
      version: row.number,
    };

    if (row.trainingId !== reader.trainingId) {
      return [{ ...fields, draft: null }];
    }

    const skillContent = SkillContentSchema.parse(row.content);
    if (row.recordTrainingId === reader.trainingId) {
      return [{ ...fields, draft: 'new', content: skillContent }];
    }

    const basePin = base?.skills.find(
      (candidate) => candidate.recordId === pin.recordId,
    );

    const baseRow =
      basePin === undefined ? undefined : rowOf(basePin.versionId);

    return [
      {
        ...fields,
        draft: 'version',
        content: skillContent,
        baseContent:
          baseRow === undefined
            ? null
            : SkillContentSchema.parse(baseRow.content),
      },
    ];
  });
}

/** What an attempt did to the base's skills: the names it attached and removed, and the skills it drafted. */
export function skillChanges(
  base: readonly VersionSkill[],
  attempt: readonly VersionSkill[],
) {
  const baseIds = new Set(base.map((skill) => skill.recordId));
  const attemptIds = new Set(attempt.map((skill) => skill.recordId));
  return {
    attached: attempt
      .filter((skill) => !baseIds.has(skill.recordId))
      .map((skill) => skill.name),
    removed: base
      .filter((skill) => !attemptIds.has(skill.recordId))
      .map((skill) => skill.name),
    drafts: attempt.flatMap((skill) =>
      skill.draft === null
        ? []
        : [{ name: skill.name, draft: skill.draft, ...skill.content }],
    ),
  };
}
