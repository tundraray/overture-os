import type { SkillVersion } from '@overture-os/contracts';

import type { RunCodeTool } from '../run-code/run-code';
import type { SessionTool } from '../tool-registry';

import { skillScriptToolName } from './script-tool-name';

/** The tool of each script of the skills, by the one code run. */
export function skillScriptTools(
  codeRun: Pick<RunCodeTool, 'scriptTool'>,
  skills: readonly SkillVersion[],
): SessionTool[] {
  return skills.flatMap(({ recordId, content }) =>
    content.scripts.map((script): SessionTool => {
      const tool = codeRun.scriptTool(
        script,
        skillScriptToolName(recordId, script.name),
      );

      return {
        kind: 'own',
        name: tool.name,
        description: tool.description,
        inputSchema: tool.argsSchema,
        tool,
      };
    }),
  );
}
