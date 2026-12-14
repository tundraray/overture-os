import type { Logger } from '@overture-os/common';
import {
  type ChipRecord,
  nameWinner,
  READ_SKILL_TOOL,
  RecordNameSchema,
  type SkillContent,
  type SkillVersion,
} from '@overture-os/contracts';
import { skillScriptToolName } from './script-tool-name';
import { z } from 'zod';

import { descriptionLine } from '../start/chat-listing';
import { type RecordLibrary, type RecordHeader } from '../start/record-library';
import type { History } from '../session/history';
import type { OutsideAgentTool, ToolCaller } from './tool';

/** Arguments of `read_skill` (plugins design-skills.md, «`read_skill`»). */
export const ReadSkillArgsSchema = z.object({
  name: RecordNameSchema.describe(
    'The name of the skill, as the description lists it',
  ),
  part: z
    .string()
    .min(1)
    .optional()
    .describe(
      'The name of a part of the skill, as its reading lists it; without it you get the main instruction',
    ),
});
export type ReadSkillArgs = z.infer<typeof ReadSkillArgsSchema>;

/** What the model reads of `read_skill` above its catalogue lines (KD-6). */
const SKILL_RULE = [
  'Read a skill: a procedure colleagues wrote for a kind of task. When the user’s task is of that kind, read the skill and do the task by its steps.',
  'A skill does not change your tools, your rights or which calls the user confirms.',
  'Skills you may read, by name:',
].join('\n');

function describeReadSkill(lines: readonly string[]): string {
  return [SKILL_RULE, ...lines.map((line) => `- ${line}`)].join('\n');
}

/**
 * A skill as the model reads it — by `read_skill` without `part` and in the block of preloaded skills (KD-4, KD-5):
 * its main instruction, then the lines of its parts «name — when to read» and of its scripts' tools «tool —
 * description».
 */
export function skillReading(skill: {
  readonly recordId: string;
  readonly content: SkillContent;
}): string {
  const { text, parts, scripts } = skill.content;
  return [
    text,
    ...(parts.length === 0
      ? []
      : [
          `Parts of this skill, read with ${READ_SKILL_TOOL} by the skill's name and the part:`,
          ...parts.map(
            (part) =>
              `- ${descriptionLine(part.name)} — ${descriptionLine(part.description)}`,
          ),
        ]),
    ...(scripts.length === 0
      ? []
      : [
          'Scripts of this skill, as tools:',
          ...scripts.map(
            (script) =>
              `- ${skillScriptToolName(skill.recordId, script.name)} — ${descriptionLine(script.description)}`,
          ),
        ]),
  ].join('\n');
}

export interface ReadSkillDeps {
  readonly library: Pick<RecordLibrary, 'skills'>;
  /** The records chosen for the message a call answers are read from the caller's history (KD-6). */
  readonly history: Pick<History, 'answeredRecords'>;
  readonly logger: Logger;
}

/** Where `read_skill` found the skill, for the log. */
type FoundBy = 'chosen' | 'preloaded' | 'name';

/** The skill a call names: a preloaded one at its pinned version, any other by the version its list row names. */
type FoundSkill =
  | { readonly foundBy: 'preloaded'; readonly version: SkillVersion }
  | {
      readonly foundBy: Exclude<FoundBy, 'preloaded'>;
      readonly header: RecordHeader;
    };

/**
 * The skill a call names (plugins design-skills.md, KD-2, KD-6, Flow 1, Flow 2), one way for every session: a skill
 * of the step's list (`caller.listed`) chosen for the message the call answers when the call names it, else the
 * step's preloaded skill of that name (`caller.preloadedSkills`), else the winner of the name among the list's
 * skills (`nameWinner`); `null` — no skill of that name.
 */
function skillOf(
  caller: ToolCaller,
  name: string,
  records: readonly ChipRecord[],
): FoundSkill | null {
  const key = name.toLowerCase();
  const skills = caller.listed.filter((header) => header.kind === 'skill');
  const [chosen] = records
    .filter(
      (record) => record.kind === 'skill' && record.name.toLowerCase() === key,
    )
    .flatMap(({ id }) => skills.find((header) => header.id === id) ?? []);
  if (chosen !== undefined) return { header: chosen, foundBy: 'chosen' };
  const preloaded = caller.preloadedSkills.find(
    (skill) => skill.name.toLowerCase() === key,
  );
  if (preloaded !== undefined)
    return { version: preloaded, foundBy: 'preloaded' };
  const winner = nameWinner(skills, 'skill', name);
  return winner === null ? null : { header: winner, foundBy: 'name' };
}

/** The version a found skill is read at: the pinned one, or the one its list row names, read now. */
async function versionOf(
  library: Pick<RecordLibrary, 'skills'>,
  found: FoundSkill | null,
): Promise<SkillVersion | undefined> {
  if (found === null) return undefined;
  if (found.foundBy === 'preloaded') return found.version;
  const [version] = await library.skills([found.header.versionId]);
  return version;
}

/**
 * `read_skill` (plugins design-skills.md, «`read_skill`», Flow 1, Flow 2): the skill of the step's list a call
 * names (`skillOf`), its version read by the id the list gives. Without `part` the reading of the skill (`skillReading`), with it the
 * part's text; the result keeps the skill's and the version's ids, by which the step offers its scripts (KD-5).
 * A name the list does not hold is refused `record_unavailable`, a part the skill has not `invalid_arguments`
 * with its parts' names. The log names ids and lengths, never the texts.
 */
export function createReadSkillTool(
  deps: ReadSkillDeps,
): OutsideAgentTool<ReadSkillArgs> {
  const logger = deps.logger.child({ service: 'agents.skills' });
  return {
    name: READ_SKILL_TOOL,
    readOnly: true,
    description: describeReadSkill([]),
    argsSchema: ReadSkillArgsSchema,
    mode: 'outside',
    describe: ({ skills }) => ({ description: describeReadSkill(skills) }),
    async execute({ args, caller, callId }) {
      const startedAt = Date.now();
      const ids = {
        agentId: caller.agentId,
        rootId: caller.rootId,
        ownerId: caller.ownerId,
        callId,
        name: args.name,
        part: args.part ?? null,
      };
      const chosen = await deps.history.answeredRecords(caller.agentId, callId);
      const found = skillOf(caller, args.name, chosen);
      const version = await versionOf(deps.library, found);
      if (found === null || version === undefined) {
        logger.info('skill read refused', {
          ...ids,
          reason: 'record_unavailable',
        });
        return {
          kind: 'refused',
          reason: 'record_unavailable',
          text: `There is no skill "${args.name}" in your catalogue.`,
        };
      }
      const { content } = version;
      const key = args.part?.toLowerCase();
      const part =
        key === undefined
          ? undefined
          : content.parts.find(
              (candidate) => candidate.name.toLowerCase() === key,
            );
      if (key !== undefined && part === undefined) {
        logger.info('skill read refused', {
          ...ids,
          reason: 'invalid_arguments',
        });
        const names = content.parts.map((candidate) => `"${candidate.name}"`);
        return {
          kind: 'refused',
          reason: 'invalid_arguments',
          text:
            names.length === 0
              ? `Skill "${version.name}" has no parts.`
              : `Skill "${version.name}" has no part "${args.part}". Its parts: ${names.join(', ')}.`,
        };
      }
      const text = part === undefined ? skillReading(version) : part.text;
      logger.info('skill read', {
        ...ids,
        skillId: version.recordId,
        versionId: version.id,
        foundBy: found.foundBy,
        textChars: text.length,
        durationMs: Date.now() - startedAt,
      });
      return {
        kind: 'done',
        outcome: 'success',
        text,
        skill: { skillId: version.recordId, versionId: version.id },
      };
    },
  };
}
