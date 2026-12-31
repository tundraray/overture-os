import { describe, expect, it, vi } from 'vitest';

import {
  createLogger,
  errorText,
  rememberSecret,
  sentrySink,
  withoutQueryParamsText,
} from './index';
import type { SentrySdk } from './sinks';
import { memorySink, type MemorySink } from './testing';

// the logger redacts, expands and truncates before both sinks.

const SECRET = 'sk-live-123';

function sentryDouble() {
  return {
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    captureException: vi.fn(),
  } satisfies SentrySdk;
}

rememberSecret(SECRET);

function setup() {
  const memory = memorySink();
  const sentry = sentryDouble();

  const logger = createLogger({
    sinks: [memory, sentrySink(sentry)],
    minLevel: 'debug',
  });

  return { memory, sentry, logger };
}

function only(memory: MemorySink) {
  expect(memory.records).toHaveLength(1);
  return memory.records[0]!;
}

describe('logger redacts, expands and truncates before both sinks', () => {
  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    [
      'field by name in any case',
      {
        Password: 'p1',
        TOKEN: 't1',
        apiKey: 'k1',
        Authorization: 'Bearer x',
        user: 'ann',
      },
      {
        Password: '[redacted]',
        TOKEN: '[redacted]',
        apiKey: '[redacted]',
        Authorization: '[redacted]',
        user: 'ann',
      },
    ],
    [
      'field by name in snake_case and with hyphens',
      { access_token: 'a1', 'x-api-key': 'k1', token_type: 'bearer' },
      {
        access_token: '[redacted]',
        'x-api-key': '[redacted]',
        token_type: 'bearer',
      },
    ],
    [
      'field by name in a nested object and array',
      {
        request: { headers: { cookie: 'c=1', accept: 'json' } },
        list: [{ dsn: 'https://d' }, 'plain'],
      },
      {
        request: { headers: { cookie: '[redacted]', accept: 'json' } },
        list: [{ dsn: '[redacted]' }, 'plain'],
      },
    ],
    [
      'secret value inside a field string',
      { url: `https://api?key=${SECRET}&x=1`, nested: [`a ${SECRET} b`] },
      { url: 'https://api?key=[redacted]&x=1', nested: ['a [redacted] b'] },
    ],
    [
      'date as an ISO string at any depth, an invalid one as null',
      {
        at: new Date('2026-12-25T10:30:00.000Z'),
        run: { dates: [new Date('2026-01-02T03:04:05.006Z')] },
        broken: new Date('nope'),
        token: new Date('2026-12-25T10:30:00.000Z'),
      },
      {
        at: '2026-12-25T10:30:00.000Z',
        run: { dates: ['2026-01-02T03:04:05.006Z'] },
        broken: null,
        token: '[redacted]',
      },
    ],
  ])('%s', (_name, fields, expected) => {
    const { memory, sentry, logger } = setup();

    logger.info('call done', fields);

    expect(only(memory).fields).toEqual(expected);
    expect(sentry.logger.info).toHaveBeenCalledTimes(1);
    expect(sentry.logger.info).toHaveBeenCalledWith('call done', expected);
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it('redacts by value only secrets of 8 or more characters; a shorter one still by field name', () => {
    rememberSecret('agent');
    rememberSecret('pass-123');
    const { memory, logger } = setup();

    logger.info('agents started with pass-123', {
      table: 'agent_sessions',
      password: 'agent',
    });

    expect(only(memory)).toMatchObject({
      message: 'agents started with [redacted]',
      fields: { table: 'agent_sessions', password: '[redacted]' },
    });
  });

  it('expands error with cause and stack, redacted, into both sinks', () => {
    const { memory, sentry, logger } = setup();
    const cause = new TypeError(`bad key ${SECRET}`);
    cause.stack = 'TypeError: bad key\n    at inner';
    const error = new Error(`request failed ${SECRET}`, { cause });
    error.stack = 'Error: request failed\n    at outer';

    logger.error('step failed', { error, taskId: 't-1' });

    const expectedFields = {
      taskId: 't-1',
      error: {
        name: 'Error',
        message: 'request failed [redacted]',
        stack: 'Error: request failed\n    at outer',
        cause: {
          name: 'TypeError',
          message: 'bad key [redacted]',
          stack: 'TypeError: bad key\n    at inner',
        },
      },
    };

    expect(only(memory).fields).toEqual(expectedFields);
    expect(sentry.logger.error).toHaveBeenCalledTimes(1);

    expect(sentry.logger.error).toHaveBeenCalledWith(
      'step failed',
      expectedFields,
    );

    expect(sentry.captureException).toHaveBeenCalledTimes(1);
    const [captured, context] = sentry.captureException.mock.calls[0]!;
    expect(captured).toBeInstanceOf(Error);

    expect(captured).toMatchObject({
      name: 'Error',
      message: 'request failed [redacted]',
      stack: 'Error: request failed\n    at outer',
    });

    expect(context).toEqual({ extra: expectedFields });
  });

  // Security: a failed query's parameters (password hashes, tokens, client secrets) never reach a sink.
  it('logs a failed query (DrizzleQueryError shape) with its query text and cause, without its params', () => {
    const { memory, sentry, logger } = setup();
    class QueryError extends Error {
      constructor(
        readonly query: string,
        readonly params: unknown[],
        cause: Error,
      ) {
        super(
          `Failed query: ${query}
params: ${params.join(',')}`,
          { cause },
        );
      }
    }
    const param = 'client-secret-value-42';
    const query = 'update "identity_providers" set "options" = $1';

    const failure = new QueryError(
      query,
      [param, 7],
      new Error('deadlock detected'),
    );

    logger.error('provider update failed', { error: failure });

    const { fields } = only(memory);
    expect(JSON.stringify(fields)).not.toContain(param);

    expect(fields.error).toMatchObject({
      name: 'Error',
      message: `Failed query: ${query}`,
      cause: { message: 'deadlock detected' },
    });

    expect((fields.error as { stack: string }).stack).toContain(
      'logger.spec.ts',
    );

    const [captured] = sentry.captureException.mock.calls[0]!;
    expect(String((captured as Error).stack)).not.toContain(param);

    // The message as text: what Sentry's `beforeSend` cuts for an error the SDK captured by itself.
    expect(withoutQueryParamsText(failure.message)).toBe(
      `Failed query: ${query}`,
    );

    // The text kept on a task or shown to the model: the database's message only (A1).
    expect(errorText(failure)).toBe('deadlock detected');
  });

  it('truncates a string longer than 16 KiB with the number of cut bytes', () => {
    const { memory, logger } = setup();
    const long = 'a'.repeat(16 * 1024 + 10);

    logger.info('big', { body: long });

    expect(only(memory).fields).toEqual({
      body: `${'a'.repeat(16 * 1024)}…[truncated 10 bytes]`,
    });
  });
});
