import { randomUUID, type UUID } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  OnElicitation,
  Options,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import {
  CliError,
  type CliEnd,
  type CliMessage,
  type CliRunning,
  type CliSession,
  type CliTurnRun,
} from '../adapter';
import { ACTIONS_SERVER } from './calls';
import { contentOf } from './message';
import { openProgram } from './program';
import { answerRequests } from './requests';
import { openTranslator } from './translator';
import { settingSources } from './trust';
import { openTurnEnd, type ProgramMessage } from './turn-end';

/** How long the last words of a program that has gone are waited for. */
const LAST_WORDS_MS = 1000;

type Written = { id: string; content: SDKUserMessage['message']['content'] };

/** Without these the program works not as in a terminal, and tells nothing of it. */
async function optionsOf(run: CliTurnRun): Promise<Options> {
  const { folder, filesFolder, session, model, effort, actions } = run;
  const sources = await settingSources(folder, run.env);
  run.logger.info('claude code starting', {
    folderTrusted: sources.length > 1,
    model,
    effort,
  });
  return {
    systemPrompt: { type: 'preset', preset: 'claude_code' },
    settingSources: sources,
    settings: { showThinkingSummaries: true },
    settingsDelivery: 'initialize',
    includePartialMessages: true,
    forwardSubagentText: true,
    persistSession: true,
    ...(session ? { resume: session.id } : { sessionId: randomUUID() }),
    ...(model !== null && { model }),
    // The level comes from the program's own list, which may know more than the types of its SDK.
    ...(effort !== null && { extraArgs: { effort } }),
    additionalDirectories: [filesFolder],
    ...(actions.length > 0 && {
      mcpServers: {
        [ACTIONS_SERVER]: {
          type: 'sdk',
          name: ACTIONS_SERVER,
          instance: run.actionServer(),
        },
      },
      allowedTools: [`mcp__${ACTIONS_SERVER}`],
    }),
  };
}

const written = async (message: CliMessage): Promise<Written> => ({
  id: message.id,
  content: await contentOf(message),
});

/** Leads the program through one turn. */
export async function startTurn(run: CliTurnRun): Promise<CliRunning> {
  const { session, saveSession, logger } = run;
  const first: Written[] = run.compact
    ? [{ id: randomUUID(), content: '/compact' }]
    : await Promise.all(run.messages.map(written));
  const options = await optionsOf(run);

  const translator = openTranslator({
    ...run,
    signInsShown: session?.signInsShown ?? [],
  });
  const turnEnd = openTurnEnd(session?.costUsd);
  const input = new PassThrough({ objectMode: true });
  /** The messages given to the running turn that the program has not read yet. */
  const unread = new Map<string, (state: 'taken' | 'ended') => void>();
  let isOver = false;
  let isInterrupted = false;
  let saved = Promise.resolve();

  function give({ id, content }: Written): void {
    turnEnd.give(id);
    const message: SDKUserMessage = {
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
      uuid: id as UUID,
    };
    input.write(message);
  }

  const decline: OnElicitation = async ({ serverName, message }) => {
    translator.notice({ kind: 'form', server: serverName, message });
    return { action: 'decline' };
  };

  const { query, lastWords } = openProgram(
    { ...run, env: { ...run.env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' } },
    input,
    {
      ...options,
      canUseTool: answerRequests(run, translator),
      onElicitation: decline,
    },
  );

  /** The number the program itself has given: one it has not opened could not be continued. */
  let known = session;
  function remember(now: CliSession): void {
    const isKnown =
      known?.id === now.id &&
      known.signInsShown.length === now.signInsShown.length &&
      known.costUsd === now.costUsd;
    if (isKnown) return;
    known = now;
    saved = saved.then(() => saveSession(now));
    // A failure is told at the end of the turn.
    saved.catch(() => {});
  }

  function log(message: ProgramMessage): void {
    if (message.type === 'result')
      logger.info('claude code reported', {
        subtype: message.subtype,
        isError: message.is_error,
        turns: message.num_turns,
        durationMs: message.duration_ms,
      });
    else if (message.type !== 'system') return;
    else if (message.subtype === 'init')
      logger.info('claude code answering', {
        permissionMode: message.permissionMode,
        model: message.model,
        mcpServers: message.mcp_servers.length,
      });
    else if (message.subtype === 'api_retry')
      logger.info('claude code retries', {
        attempt: message.attempt,
        status: message.error_status,
        error: message.error,
      });
  }

  function read(id: string): void {
    unread.get(id)?.('taken');
    unread.delete(id);
  }

  function take(message: ProgramMessage): CliEnd | undefined {
    log(message);
    if (message.type === 'command_lifecycle') {
      if (message.state === 'started') read(message.command_uuid);
    } else {
      translator.take(message);
      if (message.type === 'result') message.user_message_uuids?.forEach(read);
      if (message.type === 'system' && message.subtype === 'init')
        remember({
          ...known,
          id: message.session_id,
          signInsShown: translator.signInsShown(),
        });
    }
    // The program counts from the beginning of the session.
    if (message.type === 'result' && known)
      remember({ ...known, costUsd: message.total_cost_usd });
    return turnEnd.take(message);
  }

  const over = Promise.withResolvers<CliEnd>();
  const end = over.promise.then(async (own) => {
    await saved;
    return own;
  });
  // The caller hears of a failure; the turn may also break before it is handed over.
  end.catch(() => {});

  function finish(outcome: CliEnd['outcome'] | 'lost'): void {
    isOver = true;
    translator.finish(outcome);
    for (const settle of unread.values()) settle('ended');
  }

  /** Reads on after the end too: to leave the stream is to kill the program, and its commands would live on. */
  async function follow(): Promise<void> {
    try {
      for await (const message of query) {
        const own = isOver ? undefined : take(message);
        if (!own) continue;
        finish(own.outcome);
        over.resolve(own);
      }
    } catch (error) {
      logger.info('claude code stream closed', {
        errorName: (error as Error).name,
      });
    }
    if (isOver) return;
    await delay(LAST_WORDS_MS);
    finish('lost');
    const detail = lastWords();
    logger.error('claude code has gone', { hasLastWords: detail !== '' });
    over.reject(
      new CliError({ reason: 'cli_failed', ...(detail !== '' && { detail }) }),
    );
  }

  void follow().catch(over.reject);
  first.forEach(give);
  await Promise.race([
    query.initializationResult(),
    // A program that has ended already tells its reason better than the lost answer does.
    end,
  ]).catch(() => end);

  return {
    end,
    async send(message) {
      const ready = await written(message);
      if (isOver || isInterrupted) return 'ended';
      const { promise, resolve } = Promise.withResolvers<'taken' | 'ended'>();
      unread.set(message.id, resolve);
      give(ready);
      return promise;
    },
    async interrupt() {
      isInterrupted = true;
      translator.interrupt();
      turnEnd.interrupt();
      // The published types leave out the option: without it a message still unread starts one more answer.
      const program: {
        interrupt: (options: { cancelQueued: true }) => Promise<unknown>;
      } = query;
      await program.interrupt({ cancelQueued: true });
    },
  };
}
