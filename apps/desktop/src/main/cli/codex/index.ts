import type { CliAdapter } from '../adapter';
import { checkAccount } from './account';
import { startTurn } from './turn';

const isArm = process.arch === 'arm64';

/** Codex, led by its own protocol. */
export const codex: CliAdapter = {
  program: {
    name: 'codex',
    npm: [
      'node_modules',
      '@openai',
      'codex',
      'node_modules',
      '@openai',
      isArm ? 'codex-win32-arm64' : 'codex-win32-x64',
      'vendor',
      isArm ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc',
      'bin',
      'codex.exe',
    ],
    minVersion: '0.180.0',
  },
  interruptMs: 5000,
  check: checkAccount,
  start: startTurn,
};
