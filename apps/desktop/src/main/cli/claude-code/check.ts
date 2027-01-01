import { PassThrough } from 'node:stream';
import type { Query } from '@anthropic-ai/claude-agent-sdk';

import type { CliCheck, CliRun } from '../adapter';

import { openProgram } from './program';

/** The reason the program itself gives for not starting; `undefined` — it speaks another protocol. */
async function refusalOf(query: Query): Promise<string | undefined> {
  try {
    for await (const message of query) {
      if (message.type === 'result' && message.subtype !== 'success') {
        return message.startup_failure_reason;
      }
    }
  } catch {
    // The process has ended without a report.
  }

  return undefined;
}

/** Asks the program about itself. It gets no message and starts neither hooks nor MCP servers. */
export async function check(run: CliRun): Promise<CliCheck> {
  const { query } = openProgram(run, new PassThrough({ objectMode: true }), {
    settingSources: ['user'],
    settings: { disableAllHooks: true },
    settingsDelivery: 'initialize',
    strictMcpConfig: true,
    persistSession: false,
  });

  const answer = await query.initializationResult().catch(() => undefined);
  if (!answer) {
    const reason = await refusalOf(query);
    if (reason === undefined) return { status: 'newer' };

    throw new Error('The program refused to start');
  }

  const { account, models } = answer;

  const { apiProvider, email, organization, tokenSource, apiKeySource } =
    account;

  const isSignedIn =
    (apiProvider !== undefined && apiProvider !== 'firstParty') ||
    [email, tokenSource, apiKeySource].some(
      (value) => value !== undefined && value !== 'none',
    );

  if (!isSignedIn) return { status: 'sign_in' };

  return {
    status: 'ready',
    account: email ?? organization ?? null,
    models: models.map(({ value, displayName, supportedEffortLevels }) => ({
      id: value,
      name: displayName,
      efforts: supportedEffortLevels ?? [],
    })),
  };
}
