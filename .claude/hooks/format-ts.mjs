// Formats the TypeScript files an agent changed, once, when that agent finishes its turn.
// PostToolUse (Edit, Write) notes the file; Stop and SubagentStop format the noted files.
// The list is kept per agent, so parallel agents do not reformat each other's files mid-edit.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

const input = JSON.parse(readFileSync(0, 'utf8'));
const root = process.env.CLAUDE_PROJECT_DIR;
const list = join(
  tmpdir(),
  `claude-format-${input.session_id}-${input.agent_id ?? 'main'}.txt`,
);

if (input.hook_event_name === 'PostToolUse') {
  const file = relative(root, input.tool_input.file_path);
  if (/\.tsx?$/.test(file) && !file.startsWith('..'))
    appendFileSync(list, `${file}\n`);
} else if (existsSync(list)) {
  const noted = new Set(readFileSync(list, 'utf8').trim().split('\n'));
  rmSync(list);
  const files = [...noted].filter((file) => existsSync(join(root, file)));
  if (files.length > 0)
    execFileSync(
      process.execPath,
      ['node_modules/prettier/bin/prettier.cjs', '--write', ...files],
      { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] },
    );
}
