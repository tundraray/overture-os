import {
  query,
  type Options,
  type Query,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';

import { outputTail } from '../../project-folder/program-output';
import type { CliRun } from '../adapter';

/** The installed program under the SDK, which only gives it its arguments; the app starts and ends the process. */
export function openProgram(
  { file, folder, env, launch }: CliRun,
  prompt: AsyncIterable<SDKUserMessage>,
  options: Options,
): { query: Query; lastWords: () => string } {
  const errors = outputTail();
  return {
    query: query({
      prompt,
      options: {
        ...options,
        pathToClaudeCodeExecutable: file,
        cwd: folder,
        env,
        spawnClaudeCodeProcess: ({ args, env: whole }) => {
          const child = launch(args, whole);
          child.stderr.on('data', errors.add);
          return child;
        },
      },
    }),
    lastWords: errors.lastWords,
  };
}
