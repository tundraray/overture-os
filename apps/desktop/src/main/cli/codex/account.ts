import { z } from 'zod';

import type { CliCheck, CliRun } from '../adapter';

import { connect, RefusedError, type Connection } from './connection';
import { readModels } from './models';
import { AccountSchema } from './protocol';

const readAccount = (program: Connection) =>
  program.call('account/read', { refreshToken: false }, AccountSchema);

/** A provider of the user's own may need no sign-in. */
export async function needsSignIn(program: Connection): Promise<boolean> {
  const { account, requiresOpenaiAuth } = await readAccount(program);
  return account === null && requiresOpenaiAuth;
}

/** Whether Codex can work, told by the program itself; sends no message to a model. */
export async function checkAccount(run: CliRun): Promise<CliCheck> {
  const program = connect(run.launch(['app-server']), run.logger);

  try {
    await program.initialize();
    const { account, requiresOpenaiAuth } = await readAccount(program);
    if (account === null && requiresOpenaiAuth) return { status: 'sign_in' };

    return {
      status: 'ready',
      account: account?.email || null,
      models: (await readModels(program)).map(
        ({ id, displayName, supportedReasoningEfforts }) => ({
          id,
          name: displayName,
          efforts: supportedReasoningEfforts.map(
            ({ reasoningEffort }) => reasoningEffort,
          ),
        }),
      ),
    };
  } catch (error) {
    // The program answers, but not in the words this version of the app knows.
    if (error instanceof RefusedError || error instanceof z.ZodError) {
      return { status: 'newer' };
    }

    throw error;
  }
}
