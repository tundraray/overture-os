import { homedir } from 'node:os';
import { join } from 'node:path';

import type { CliAdapter } from '../adapter';

import { check } from './check';
import { startTurn } from './turn';

export const claudeCode: CliAdapter = {
  program: {
    name: 'claude',
    npm: ['node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'],
    installerFolder: join(homedir(), '.local', 'bin'),
  },
  check,
  start: startTurn,
};
