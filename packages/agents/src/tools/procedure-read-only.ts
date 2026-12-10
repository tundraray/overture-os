import { RUN_CODE_TOOL, scriptNameOf } from '@overture-os/contracts';

import { TASK_LIST_TOOLS } from './task-list/task-list-tools';
import { isMcp, type SessionTool } from './tool-registry';
import type { ToolCaller } from './tool';

export const PROCEDURE_READ_ONLY_TEXT =
  'This procedure operation may only read external data.';

/** One decision for the model's offer and the check of its actual call. */
export function procedureReadTool(
  tool: SessionTool,
  caller: Pick<ToolCaller, 'procedureReadOnly'>,
): SessionTool | null {
  if (caller.procedureReadOnly !== true) return tool;
  if (isMcp(tool)) return tool.mcp.readOnly === true ? tool : null;

  // Only the platform's own read tools and its local task list are admitted.
  if (tool.kind === 'external') return null;
  const { confirmation, attendedOnly, readOnly } = tool.tool;
  if (attendedOnly === true) return null;
  if (tool.kind === 'own' && tool.name === RUN_CODE_TOOL) {
    const reading = confirmation?.withoutCard;
    if (reading?.argsSchema === undefined) return null;
    return {
      ...tool,
      description: reading.description,
      inputSchema: reading.argsSchema,
    };
  }
  if (confirmation !== undefined) return null;
  if (tool.kind === 'own' && scriptNameOf(tool.name, null) !== null)
    return tool;
  if (TASK_LIST_TOOLS.some((name) => name === tool.name)) return tool;
  return readOnly === true ? tool : null;
}
