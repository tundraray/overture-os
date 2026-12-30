import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import type { z } from 'zod';
import { outputTail } from '../../project-folder/program-output';
import { CliError, type CliRun } from '../adapter';
import {
  AnySchema,
  KNOWN_NOTIFICATIONS,
  LineSchema,
  NotificationSchema,
  type Notification,
  type RequestId,
} from './protocol';

/** How long the last lines of a program that has gone are waited for. */
const LAST_LINES_MS = 1000;
const STDERR_LINES = 10;

/** The program refused a request; its own words go to the user. */
export class RefusedError extends CliError {
  constructor(message: string) {
    super({ reason: 'cli_failed', ...(message && { detail: message }) });
  }
}

export type Listener = {
  onNotification: (notification: Notification) => void;
  onRequest: (id: RequestId, method: string, params: unknown) => void;
  /** The program has gone, or a message the turn depends on could not be read. */
  onLost: (error: unknown) => void;
};

/** JSON-RPC with `codex app-server` over its input and output. */
export function connect(
  child: ChildProcessWithoutNullStreams,
  logger: CliRun['logger'],
) {
  const waiting = new Map<number, PromiseWithResolvers<unknown>>();
  let lastId = 0;
  let listener: Listener | undefined;
  /** What came before anybody listened. */
  const early: (() => void)[] = [];
  let lost: { error: unknown } | undefined;
  const errors = outputTail();
  child.stderr.on('data', (chunk: Buffer) => errors.add(chunk));

  const send = (message: object) =>
    child.stdin.write(`${JSON.stringify(message)}\n`);

  function lose(error: unknown): void {
    if (lost) return;
    lost = { error };
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
    listener?.onLost(error);
  }

  function deliver(give: () => void): void {
    if (listener) give();
    else early.push(give);
  }

  function read(line: string): void {
    const message = LineSchema.parse(JSON.parse(line));
    if (!('method' in message)) {
      const call = waiting.get(message.id);
      waiting.delete(message.id);
      if ('error' in message)
        call?.reject(new RefusedError(message.error.message));
      else call?.resolve(message.result);
    } else if ('id' in message) {
      const { id, method, params } = message;
      deliver(() => listener?.onRequest(id, method, params));
    } else if (KNOWN_NOTIFICATIONS.has(message.method)) {
      const notification = NotificationSchema.parse(message);
      deliver(() => listener?.onNotification(notification));
    }
  }

  const lines = createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    if (lost) return;
    try {
      read(line);
    } catch (error) {
      logger.error('codex message not read', {
        errorName: (error as Error).name,
      });
      lose(error);
    }
  });

  const closed = once(child, 'close');
  child.once('exit', (exitCode, signal) => {
    logger.info('codex exited', { exitCode, signal });
    void Promise.race([
      closed,
      delay(LAST_LINES_MS, undefined, { ref: false }),
    ]).then(() => {
      const detail = errors
        .read()
        .toString()
        .trim()
        .split(/\r?\n/)
        .slice(-STDERR_LINES)
        .join('\n');
      lose(new CliError({ reason: 'cli_failed', ...(detail && { detail }) }));
    });
  });

  async function call<Schema extends z.ZodType>(
    method: string,
    params: object,
    answer: Schema,
  ): Promise<z.infer<Schema>> {
    if (lost) throw lost.error;
    const id = ++lastId;
    const reply = Promise.withResolvers<unknown>();
    waiting.set(id, reply);
    send({ id, method, params });
    return answer.parse(await reply.promise);
  }

  return {
    call,
    respond: (id: RequestId, result: object) => send({ id, result }),
    refuse: (id: RequestId) =>
      send({ id, error: { code: -32601, message: 'Not supported' } }),
    /** Hands over what has come so far, then everything as it comes. */
    listen(to: Listener): void {
      listener = to;
      for (const give of early.splice(0)) give();
      if (lost) to.onLost(lost.error);
    },
    async initialize(): Promise<void> {
      await call(
        'initialize',
        {
          clientInfo: {
            name: 'overture_desktop',
            title: 'Overture OS',
            version: '1.0.0',
          },
          capabilities: { experimentalApi: true },
        },
        AnySchema,
      );
      send({ method: 'initialized' });
    },
  };
}
export type Connection = ReturnType<typeof connect>;
