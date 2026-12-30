import type { CliExecutor } from '@overture-os/contracts';
import type { CliAdapter } from './adapter';

/** The programs this version of the app can lead. */
export const CLI_ADAPTERS: Partial<Record<CliExecutor, CliAdapter>> = {};
