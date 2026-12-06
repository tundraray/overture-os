import { SCRIPT_TOOL_PREFIX } from '@overture-os/contracts';

/** The tool a saved script is to its owner's model (KD-4). */
export function scriptToolName(name: string): string {
  return `${SCRIPT_TOOL_PREFIX}${name}`;
}

/**
 * The tool a skill's script is (plugins design-skills.md KD-5): the first 6 hex characters of the skill's id keep
 * two skills' scripts of one name apart.
 */
export function skillScriptToolName(skillId: string, name: string): string {
  return `${SCRIPT_TOOL_PREFIX}${skillId.slice(0, 6)}_${name}`;
}
