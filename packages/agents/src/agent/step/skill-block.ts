import {
  READ_SKILL_TOOL,
  type RecordPin,
  type SkillScript,
  type SkillVersion,
} from '@overture-os/contracts';
import type { StepContext } from '@overture-os/runtime';

import { descriptionLine } from '../../start/chat-listing';
import type { HistoryEntry, StateSection } from '../../session/history-entries';
import {
  pinnedSkills,
  type RecordHeader,
  type SkippedPin,
} from '../../start/record-library';
import { skillReading } from '../../tools/read-skill';
import type { BaseAgent } from '../base-agent';
import type { SessionHistory } from '../agent-state';
import { skillKey } from '../rules/request-start';

/** The skills a step loads, read in one `skills` call (plugins design-skills.md, KD-4, KD-5). */
export interface StepSkills {
  /** The version's preloaded skills the step keeps, in the version's order: a section of the state each. */
  readonly preloaded: readonly SkillVersion[];
  /** The preloaded skills, then those a successful `read_skill` in the history the model sees read: their scripts are tools. */
  readonly loaded: readonly SkillVersion[];
  /** The pairs left out: their record left the owner's list, or their version is gone. */
  readonly skipped: readonly SkippedPin[];
}

/** The pairs of the successful `read_skill` calls among the entries, as their results keep them. */
function readSkillPins(entries: readonly HistoryEntry[]): RecordPin[] {
  return entries.flatMap((entry) =>
    entry.kind === 'tool_result' &&
    entry.content.tool === READ_SKILL_TOOL &&
    entry.content.server === null &&
    entry.content.outcome === 'success' &&
    entry.content.skill !== undefined
      ? [
          {
            recordId: entry.content.skill.skillId,
            versionId: entry.content.skill.versionId,
          },
        ]
      : [],
  );
}

/**
 * The skills of a step: the pairs the version pins and the pairs `read_skill` read in the history the model sees —
 * the fork's prefix included —, the first pair of each record, read in one `skills` call. A pair stays while the
 * task owner's list (`listed`) holds its record, or while it is a draft of the task owner; the version is the
 * pair's, never the list's. Never kept.
 */
export async function stepSkills(
  agent: Pick<BaseAgent, 'library'>,
  pins: readonly RecordPin[],
  view: SessionHistory,
  listed: readonly RecordHeader[],
  ownerId: string,
): Promise<StepSkills> {
  const read = readSkillPins([
    ...(view.forkPrefix?.entries ?? []),
    ...view.entries,
  ]);
  const seen = new Set<string>();
  const unique = [...pins, ...read].filter((pin) => {
    if (seen.has(pin.recordId)) return false;
    seen.add(pin.recordId);
    return true;
  });
  const { kept, skipped } = await pinnedSkills(
    agent.library,
    listed,
    unique,
    ownerId,
  );
  const preloadedIds = new Set(pins.map((pin) => pin.versionId));
  return {
    preloaded: kept.filter((skill) => preloadedIds.has(skill.id)),
    loaded: kept,
    skipped,
  };
}

/**
 * The scripts of the step's loaded skills (KD-5): each is an own tool of the agent for this step (`skillScriptToolsOf`),
 * so the model step and the tool step offer and run the same set. The log names the skills and their tools' count.
 */
export function skillScriptsOf(
  ctx: StepContext,
  loaded: readonly SkillVersion[],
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
        skillId: skill.recordId,
        versionId: skill.id,
        tools: skill.content.scripts.length,
      })),
    });
  }
  return withScripts.flatMap((skill) =>
    skill.content.scripts.map((script) => ({
      skillId: skill.recordId,
      script,
    })),
  );
}

/**
 * The sections of the preloaded skills (plugins design-skills.md, KD-4; step-prompt-block.md): one a skill of
 * `stepSkills`, as `read_skill` reads it under a line with its name, in the order of the version's pairs. A skill is an
 * instruction, so it goes without the data envelope. A pair the step left out is named in the log with its reason;
 * the run goes on. The log carries ids and lengths, never the texts.
 */
export function skillSections(
  ctx: StepContext,
  pins: readonly RecordPin[],
  skills: Pick<StepSkills, 'preloaded' | 'skipped'>,
): StateSection[] {
  if (pins.length === 0) return [];
  const pinned = new Set(pins.map((pin) => pin.versionId));
  const sections = skills.preloaded.map((skill) => ({
    key: skillKey(skill.recordId),
    text: `## Skill "${descriptionLine(skill.name)}"\n${skillReading(skill)}`,
  }));
  ctx.logger.info('preloaded skills read', {
    agentId: ctx.taskId,
    rootId: ctx.rootId,
    ownerId: ctx.ownerId,
    stepNo: ctx.stepNo,
    pinned: pins,
    loaded: skills.preloaded.map((skill) => skill.recordId),
    skipped: skills.skipped.filter((pin) => pinned.has(pin.versionId)),
    chars: sections.reduce((sum, { text }) => sum + text.length, 0),
  });
  return sections;
}
