import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { app } from 'electron';
import type { Logger } from '@overture-os/common';
import {
  CliExecutorSchema,
  type CliExecutor,
  type CliState,
} from '@overture-os/contracts';
import type { CliAdapter } from './adapter';
import { CLI_ADAPTERS } from './adapters';
import { findCli } from './find-cli';

const CHECK_MS = 60_000;

async function ask(
  { program, check }: CliAdapter,
  logger: Logger,
): Promise<CliState> {
  // The program reads the settings of the folder it starts in, and this one has none.
  const folder = join(app.getPath('userData'), 'cli-check');
  await mkdir(folder, { recursive: true });
  const found = await findCli(program, folder, logger);
  if (found.status !== 'found') return found;
  const { version, cli } = found;
  try {
    const answer = await Promise.race([
      check(cli.run),
      delay(CHECK_MS, undefined, { ref: false }).then(() => {
        throw new Error('The program did not answer the check');
      }),
    ]);
    return { ...answer, version };
  } finally {
    await cli.stop();
  }
}

/** Whether the CLIs of this computer can work. The answers stay on it. */
export function createReadiness(logger: Logger) {
  const states = new Map<CliExecutor, CliState>();
  const checks = new Map<CliExecutor, Promise<CliState>>();

  async function run(executor: CliExecutor): Promise<CliState> {
    const start = Date.now();
    const log = logger.child({ executor });
    const adapter = CLI_ADAPTERS[executor];
    let state: CliState = { status: 'failed' };
    try {
      if (adapter) state = await ask(adapter, log);
    } catch (error) {
      // The message may hold a path or the program's own words.
      const { name, code } = error as NodeJS.ErrnoException;
      log.error('cli check failed', { errorName: name, code });
    }
    log.info('cli checked', {
      status: state.status,
      ...('version' in state && { version: state.version }),
      durationMs: Date.now() - start,
    });
    states.set(executor, state);
    return state;
  }

  /** A check that already runs answers for the new one too. */
  function check(executor: CliExecutor): Promise<CliState> {
    const running = checks.get(executor);
    if (running) return running;
    states.set(executor, { status: 'checking' });
    const started = run(executor).finally(() => checks.delete(executor));
    checks.set(executor, started);
    return started;
  }

  return {
    check,
    checkAll: () => {
      for (const executor of CliExecutorSchema.options) void check(executor);
    },
    state: (executor: CliExecutor): CliState =>
      states.get(executor) ?? { status: 'checking' },
  };
}
