import type { CliExecutor } from '@overture-os/contracts';

import type { CliAdapter } from './adapter';
import { claudeCode } from './claude-code';
import { codex } from './codex';

/** The programs this version of the app can lead. */
export const CLI_ADAPTERS: Record<CliExecutor, CliAdapter> = {
  claude_code: claudeCode,
  codex,
};
