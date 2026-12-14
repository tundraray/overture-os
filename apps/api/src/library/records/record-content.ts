import {
  isStartable,
  pinnedRecordIds,
  type RecordBody,
  type RecordPin,
} from '@overture-os/contracts';
import type { SaveBody } from '../library.types';

/**
 * One holder of a model and servers: the agent or the deep agent itself (`subagent` `null`), or a
 * subagent. A `null` model is the default chat model, resolved at the start (KD-5).
 */
export interface ContentPart {
  readonly subagent: string | null;
  /** Where the part lives in the content: `''` for the record itself, `subagents.N` for a subagent. */
  readonly path: string;
  readonly servers: readonly string[];
  readonly model: string | null;
}

/** The path of a field of a part, as a refusal names it (deep-agents KD-4): `servers`, `subagents.1.model`. */
export function fieldPath(
  part: ContentPart,
  field: 'servers' | 'model',
): string {
  return part.path === '' ? field : `${part.path}.${field}`;
}

/**
 * Every model of the content with its servers: an agent's one, a deep agent's own and its subagents'; a skill
 * and a plugin have none.
 */
export function contentParts(body: RecordBody | SaveBody): ContentPart[] {
  if (!isStartable(body)) return [];
  const { servers, model } = body.content;
  const own: ContentPart = { subagent: null, path: '', servers, model };
  if (body.kind === 'agent') return [own];
  return [
    own,
    ...body.content.subagents.map((subagent, index) => ({
      subagent: subagent.name,
      path: `subagents.${index}`,
      servers: subagent.servers,
      model: subagent.model,
    })),
  ];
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

/** The content a save writes: an agent's or a deep agent's with its chosen skills pinned, any other as the body has it. */
export function pinnedContent(
  body: SaveBody,
  attachable: readonly RecordPin[],
  previous: RecordBody | null,
): RecordBody['content'] {
  if (!isStartable(body)) return body.content;
  const kept =
    previous !== null && isStartable(previous) ? previous.content.skills : [];
  return {
    ...body.content,
    skills: pinSkills(body.content.skills, attachable, kept),
  };
}

/** Names are unique without regard to case, as the unique indexes compare `lower(name)` (DC-8). */
export function isNameTaken(
  name: string,
  takenNames: readonly string[],
): boolean {
  const key = name.toLowerCase();
  return takenNames.some((taken) => taken.toLowerCase() === key);
}
