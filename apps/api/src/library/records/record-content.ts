import {
  isStartable,
  pinnedRecordIds,
  type ContentPart,
  type RecordBody,
  type RecordPin,
} from '@overture-os/contracts';

import type { SaveBody } from '../library.types';

/** The path of a field of a part, as a refusal names it (deep-agents KD-4): `servers`, `subagents.1.model`. */
export function fieldPath(
  part: ContentPart,
  field: 'servers' | 'model',
): string {
  return part.path === '' ? field : `${part.path}.${field}`;
}

/** The skill records an agent's or a deep agent's stored version pins; a skill and a plugin hold none. */
export function contentSkills(body: RecordBody): readonly string[] {
  return isStartable(body) ? pinnedRecordIds(body.content.skills) : [];
}

/** The skill records a save's body chooses; a skill and an app choose none. */
export function bodySkills(body: SaveBody): readonly string[] {
  return isStartable(body) ? body.content.skills : [];
}

/**
 * The pairs a saved version pins, in the order of `recordIds`: each skill at the version its author may attach it in
 * now (`attachable`), else — a skill he no longer sees — at its pair in the previous version. The save rule has
 * refused every other skill before.
 */
export function pinSkills(
  recordIds: readonly string[],
  attachable: readonly RecordPin[],
  previous: readonly RecordPin[],
): RecordPin[] {
  return recordIds.map((recordId) => {
    const pin =
      attachable.find((skill) => skill.recordId === recordId) ??
      previous.find((skill) => skill.recordId === recordId);
    if (pin === undefined)
      throw new Error(`skill ${recordId} is neither attachable nor kept`);
    return { recordId, versionId: pin.versionId };
  });
}

/**
 * The content a save writes: an agent's or a deep agent's with its chosen skills pinned, any other as the body has it. An agent
 * someone saves is always on a model: the agents of the CLIs are only shipped.
 */
export function pinnedContent(
  body: SaveBody,
  attachable: readonly RecordPin[],
  previous: RecordBody | null,
): RecordBody['content'] {
  if (!isStartable(body)) return body.content;
  const kept =
    previous !== null && isStartable(previous) ? previous.content.skills : [];
  const skills = pinSkills(body.content.skills, attachable, kept);
  return body.kind === 'agent'
    ? { ...body.content, executor: 'model', skills }
    : { ...body.content, skills };
}

/** Names are unique without regard to case, as the unique indexes compare `lower(name)` (DC-8). */
export function isNameTaken(
  name: string,
  takenNames: readonly string[],
): boolean {
  const key = name.toLowerCase();
  return takenNames.some((taken) => taken.toLowerCase() === key);
}
