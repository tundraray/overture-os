import { openActionHttp, type ActionHttp } from '../action-http';
import { ACTIONS_SERVER } from '../action-server';
import {
  CliError,
  type CliEnd,
  type CliMessage,
  type CliRunning,
  type CliTurnRun,
} from '../adapter';

import { needsSignIn } from './account';
import { connect, RefusedError, type Connection } from './connection';
import { failureOf, isSessionMissing, resetTime } from './failure';
import { modelChoice, type ModelChoice } from './models';
import {
  AnySchema,
  RateLimitsSchema,
  ThreadSchema,
  type Notification,
} from './protocol';
import { openRequests } from './requests';
import { openTranslator, type ProgramEnd } from './translator';

/** An action may wait for the user's card; the program's own limit is five minutes. */
const ACTION_TIMEOUT_S = 3600;

/** A picture goes as a picture, any other file by its path in the text. */
function inputOf({ text, files }: CliMessage) {
  const isPicture = ({ kind }: CliMessage['files'][number]) => kind === 'image';

  const paths = files
    .filter((file) => !isPicture(file))
    .map(({ path }) => path);

  const whole = [text, paths.join('\n')].filter(Boolean).join('\n\n');
  return [
    ...files
      .filter(isPicture)
      .map(({ path }) => ({ type: 'localImage', path })),
    ...(whole === '' ? [] : [{ type: 'text', text: whole, text_elements: [] }]),
  ];
}

const actionConfig = ({ url, headers }: ActionHttp) => ({
  mcp_servers: {
    [ACTIONS_SERVER]: {
      url,
      http_headers: headers,
      // The server decides about every action, so the program does not ask a second time.
      default_tools_approval_mode: 'approve',
      tool_timeout_sec: ACTION_TIMEOUT_S,
    },
  },
});

/** Begins the conversation's session or goes on with it, and returns its id. */
async function openThread(
  program: Connection,
  { folder, session }: CliTurnRun,
  http: ActionHttp | undefined,
): Promise<string> {
  const servers = http ? actionConfig(http) : {};
  if (session) {
    try {
      await program.call(
        'thread/resume',
        { threadId: session.id, excludeTurns: true, config: servers },
        ThreadSchema,
      );
    } catch (error) {
      if (
        error instanceof RefusedError &&
        isSessionMissing(error.failure.detail)
      ) {
        throw new CliError({ reason: 'cli_session_missing' });
      }

      throw error;
    }

    return session.id;
  }

  const { thread } = await program.call(
    'thread/start',
    { cwd: folder, config: servers },
    ThreadSchema,
  );

  return thread.id;
}

function leadTurn(
  program: Connection,
  run: CliTurnRun,
  threadId: string,
  http: ActionHttp | undefined,
  choice: ModelChoice,
) {
  const { logger } = run;
  const over = Promise.withResolvers<ProgramEnd>();
  let stopping: Promise<void> | undefined;
  /** Codex can go on with a session only once a turn has started in it. */
  let isLasting = run.session !== undefined;
  let saving = Promise.resolve();

  const translator = openTranslator({
    ...run,
    threadId,
    hasActions: http !== undefined,
    signInsShown: run.session?.signInsShown ?? [],
    onEnd: over.resolve,
  });

  const requests = openRequests({ run, program, translator });

  async function startTurn(method: string, params: object): Promise<void> {
    translator.ask();
    await program.call(method, { threadId, ...params }, AnySchema);
  }

  const startWith = (messages: readonly CliMessage[]) =>
    startTurn('turn/start', {
      input: messages.flatMap(inputOf),
      ...choice,
    });

  async function stopSession({
    threadId: id,
    turnId,
  }: {
    threadId: string;
    turnId?: string;
  }): Promise<void> {
    try {
      if (turnId !== undefined) {
        await program.call(
          'turn/interrupt',
          { threadId: id, turnId },
          AnySchema,
        );
      }

      // An interrupted turn leaves its command running.
      await program.call(
        'thread/backgroundTerminals/clean',
        { threadId: id },
        AnySchema,
      );
    } catch (error) {
      // The turn may have ended by itself; whatever is left goes with the program.
      logger.info('codex session not stopped', {
        threadId: id,
        errorName: (error as Error).name,
      });
    }
  }

  function onNotification(notification: Notification): void {
    const { method, params } = notification;
    if (method === 'serverRequest/resolved') {
      requests.resolved(params.requestId);
    }
    if (method === 'item/started' && params.item.type === 'fileChange') {
      requests.noteEdit(
        params.item.id,
        params.item.changes.flatMap(({ path, kind }) =>
          kind.move_path ? [path, kind.move_path] : [path],
        ),
      );
    }
    if (method === 'turn/started') {
      logger.info('codex turn started', {
        threadId: params.threadId,
        turnId: params.turn.id,
      });
    }
    if (method === 'turn/completed') {
      logger.info('codex turn completed', {
        threadId: params.threadId,
        turnId: params.turn.id,
        status: params.turn.status,
        errorInfo: params.turn.error?.codexErrorInfo,
      });
    }

    const known = translator.signInsShown().length;
    translator.take(notification);
    const signInsShown = translator.signInsShown();

    const isFirstTurn =
      !isLasting && method === 'turn/started' && params.threadId === threadId;

    if (isFirstTurn) isLasting = true;
    if (isFirstTurn || (isLasting && signInsShown.length > known)) {
      saving = saving.then(() =>
        run.saveSession({ id: threadId, signInsShown }),
      );

      saving.catch(over.reject);
    }
    // A sub-agent that starts while the turn is being stopped is stopped too.
    if (stopping && method === 'turn/started') {
      void stopSession({ threadId: params.threadId, turnId: params.turn.id });
    }
  }

  program.listen({
    onNotification,
    onRequest: (id, method, params) => {
      requests.take(id, method, params).catch(over.reject);
    },
    onLost: (error) => {
      translator.lose();
      over.reject(error);
    },
  });

  async function readResetTime(): Promise<{ resetAt?: string }> {
    try {
      const resetAt = resetTime(
        await program.call('account/rateLimits/read', {}, RateLimitsSchema),
      );

      return resetAt === undefined ? {} : { resetAt };
    } catch (error) {
      logger.warn('codex limits not read', {
        errorName: (error as Error).name,
      });

      return {};
    }
  }

  async function waitEnd(): Promise<CliEnd> {
    const end = await over.promise;
    await stopping;
    await saving;
    if (end.outcome !== 'failed') return end;

    const failure = failureOf(end.error);
    return {
      outcome: 'failed',
      ...failure,
      ...(failure.reason === 'cli_limit' && (await readResetTime())),
    };
  }

  /** Adds the message to the open turn; false when the turn does not take it or is over. */
  async function steered(turnId: string, message: CliMessage) {
    try {
      await program.call(
        'turn/steer',
        { threadId, expectedTurnId: turnId, input: inputOf(message) },
        AnySchema,
      );

      return true;
    } catch (error) {
      if (!translator.isOver() && !(error instanceof RefusedError)) throw error;

      return false;
    }
  }

  return {
    startWith,
    compact: () => startTurn('thread/compact/start', {}),
    end: waitEnd(),
    send: async (message: CliMessage): Promise<'taken' | 'ended'> => {
      /** The turn that takes no more messages: its end is on the way. */
      let closing: string | undefined;

      while (!translator.isOver()) {
        const turn = translator.turn();
        if (turn.state === 'none') {
          await startWith([message]);
          return 'taken';
        }

        const changed = translator.changed();
        if (turn.state === 'open' && turn.id !== closing) {
          if (await steered(turn.id, message)) return 'taken';

          closing = turn.id;
          continue;
        }

        await changed;
      }

      return 'ended';
    },
    interrupt: async (): Promise<void> => {
      const sessions = translator.sessions();
      stopping ??= Promise.all(sessions.map(stopSession)).then(() => {});
      translator.interrupt();
      await stopping;
    },
  };
}

/** Starts a turn of Codex in the folder. */
export async function startTurn(run: CliTurnRun): Promise<CliRunning> {
  const { logger, messages, compact, actions } = run;
  const program = connect(run.launch(['app-server']), logger);
  await program.initialize();
  if (await needsSignIn(program)) throw new CliError({ reason: 'cli_sign_in' });

  const http =
    actions.length > 0
      ? await openActionHttp(run.actionServer, logger)
      : undefined;

  try {
    const threadId = await openThread(program, run, http);

    logger.info('codex session ready', {
      threadId,
      resumed: run.session !== undefined,
    });

    const choice = await modelChoice(program, run);
    const turn = leadTurn(program, run, threadId, http, choice);
    const end = turn.end.finally(() => http?.close());
    // The caller hears of the end only once the turn has started.
    end.catch(() => {});
    await (compact ? turn.compact() : turn.startWith(messages));
    return { send: turn.send, interrupt: turn.interrupt, end };
  } catch (error) {
    http?.close();
    throw error;
  }
}
