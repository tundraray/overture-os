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
    minVersion: '2.1.358',
  },
  interruptMs: 4000,
  check,
  start: startTurn,
};
