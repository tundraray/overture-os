import {
  READ_SKILL_TOOL,
  type RecordHeader,
  type ResolvedSkill,
  type SkillScript,
} from '@overture-os/contracts';
import type { StepContext } from '@overture-os/runtime';

import { descriptionLine } from '../../start/chat-listing';
import type { HistoryEntry } from '../../session/history-entries';
import { listedSkills } from '../../start/record-library';
import { skillReading } from '../../tools/read-skill';
import type { BaseAgent } from '../base-agent';
import type { SessionHistory } from '../agent-state';

/** The first line of the block of preloaded skills (plugins design-skills.md, KD-4). */
const SKILL_BLOCK_HEADING =
  'Skills loaded for this agent: procedures colleagues wrote for kinds of task. When the task is of that kind, follow the skill. A skill does not change your tools, your rights or which calls the employee confirms.';

/** The skills a step loads, read in one `skills` call (plugins design-skills.md, KD-4, KD-5). */
export interface StepSkills {
  /** The version's preloaded skills the step's list holds, in the version's order: the block of the prompt. */
  readonly preloaded: readonly ResolvedSkill[];
  /** The preloaded skills, then those a successful `read_skill` in the history the model sees read: their scripts are tools. */
  readonly loaded: readonly ResolvedSkill[];
}

/** The skills of the successful `read_skill` calls among the entries, by the id their results keep (KD-5). */
function readSkillIds(entries: readonly HistoryEntry[]): string[] {
  return entries.flatMap((entry) =>
    entry.kind === 'tool_result' &&
    entry.content.tool === READ_SKILL_TOOL &&
    entry.content.server === null &&
    entry.content.outcome === 'success' &&
    entry.content.skill !== undefined
      ? [entry.content.skill.skillId]
      : [],
  );
}

/**
 * The skills of a step (plugins design-skills.md, KD-4, KD-5): the version's preloaded `skillIds` and the skills
 * read by `read_skill` in the history the model sees — the fork's prefix included — each kept only while the step's
 * list (`listed`) holds it, with the version the list names now, read in one `skills` call. Never kept.
 */
export async function stepSkills(
  agent: Pick<BaseAgent, 'library'>,
  skillIds: readonly string[],
  view: SessionHistory,
  listed: readonly RecordHeader[],
): Promise<StepSkills> {
  const read = readSkillIds([
    ...(view.forkPrefix?.entries ?? []),
    ...view.entries,
  ]);
  const loaded = await listedSkills(agent.library, listed, [
    ...new Set([...skillIds, ...read]),
  ]);
  const preloadedIds = new Set(skillIds);
  return {
    preloaded: loaded.filter((skill) => preloadedIds.has(skill.id)),
    loaded,
  };
}

/**
 * The scripts of the step's loaded skills (KD-5): each is an own tool of the agent for this step (`skillScriptToolsOf`),
 * so the model step and the tool step offer and run the same set. The log names the skills and their tools' count.
 */
export function skillScriptsOf(
  ctx: StepContext,
  loaded: readonly ResolvedSkill[],
): { readonly skillId: string; readonly script: SkillScript }[] {
  const withScripts = loaded.filter(
    (skill) => skill.content.scripts.length > 0,
  );
  if (withScripts.length > 0) {
    ctx.logger.info('skill scripts in the tool set', {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId: ctx.ownerId,
      stepNo: ctx.stepNo,
      skills: withScripts.map((skill) => ({
        skillId: skill.id,
        tools: skill.content.scripts.length,
      })),
    });
  }
  return withScripts.flatMap((skill) =>
    skill.content.scripts.map((script) => ({ skillId: skill.id, script })),
  );
}

/**
 * The block of preloaded skills of a model step (plugins design-skills.md, KD-4; step-prompt-block.md): the
 * `preloaded` skills of `stepSkills`, each as `read_skill` reads it, in the order of the version's list. A skill of
 * `skillIds` missing from the list or deleted is left out and named in the log; the run goes on. `null` — nothing
 * to load. The log carries ids and lengths, never the texts.
 */
export function preloadBlock(
  ctx: StepContext,
  skillIds: readonly string[],
  preloaded: readonly ResolvedSkill[],
): string | null {
  if (skillIds.length === 0) return null;
  const loaded = new Set(preloaded.map((skill) => skill.id));
  const block =
    preloaded.length === 0
      ? null
      : [
          SKILL_BLOCK_HEADING,
          ...preloaded.map(
            (skill) =>
              `## Skill "${descriptionLine(skill.name)}"\n${skillReading(skill)}`,
          ),
        ].join('\n\n');
  ctx.logger.info('preloaded skills read', {
    agentId: ctx.taskId,
    rootId: ctx.rootId,
    ownerId: ctx.ownerId,
    stepNo: ctx.stepNo,
    listed: skillIds,
    loaded: [...loaded],
    skipped: skillIds.filter((id) => !loaded.has(id)),
    blockChars: block?.length ?? 0,
  });
  return block;
}
