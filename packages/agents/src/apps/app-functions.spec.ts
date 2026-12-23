import type { CodeRunner, RequestAnswer } from '@overture-os/code-runner';
import type { Logger } from '@overture-os/common';
import { describe, expect, it, vi } from 'vitest';
import type { AgentsConfig } from '../config';
import type { McpApps, McpAppToolAnswer } from '../mcp/mcp-apps';
import { AppFunctions } from './app-functions';
import type { AppStore } from './app-store';

function silentLogger(): Logger {
  const logger: Logger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    child: () => logger,
  };
  return logger;
}

/** A runner whose script reads a collection, then writes a record; it returns what each call answered. */
function readThenWrite(): CodeRunner {
  return {
    run: async (request) => {
      const signal = new AbortController().signal;
      const answers: RequestAnswer[] = [
        await request.onRequest(
          {
            op: 'call',
            id: 1,
            name: 'store_list',
            args: { collection: 'tasks' },
          },
          signal,
        ),
        await request.onRequest(
          {
            op: 'call',
            id: 2,
            name: 'store_create',
            args: { collection: 'tasks', data: { title: 'New' } },
          },
          signal,
        ),
      ];
      return {
        status: 'returned',
        value: JSON.stringify(answers.map((answer) => answer.kind)),
        output: '',
      };
    },
  };
}

// A trial runs a function before its version is saved: it may read the app's store but never write it.
// Catches a trial that creates, changes or deletes the records of a user's app while an agent is still building it.
describe('AppFunctions', () => {
  it.each([
    { mode: 'run' as const, written: 1, answers: ['value', 'value'] },
    { mode: 'trial' as const, written: 0, answers: ['value', 'error'] },
  ])(
    'a $mode reads the store and writes $written records',
    async ({ mode, written, answers }) => {
      const list = vi.fn(() => Promise.resolve([]));
      const create = vi.fn(() =>
        Promise.resolve({
          id: 'r1',
          createdAt: '2026-12-16T00:00:00.000Z',
          updatedAt: '2026-12-16T00:00:00.000Z',
        }),
      );
      const functions = new AppFunctions(
        readThenWrite(),
        { codeRun: { timeoutMs: 1000, memoryMb: 64 } } as AgentsConfig,
        { list, create } as unknown as AppStore,
        {} as McpApps,
        () => Promise.resolve(),
        silentLogger(),
      );

      const run = {
        scope: { appId: 'app-1', viewerId: 'user-1' },
        fn: { name: 'addTask', description: 'Adds a task', code: '' },
        input: {},
        signal: new AbortController().signal,
      };
      const answer =
        mode === 'run'
          ? await functions.run(run)
          : (await functions.trial(run)).answer;

      expect(answer).toEqual({ kind: 'value', value: answers });
      expect(list).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledTimes(written);
    },
  );

  // A trial names each MCP call that gave no data even when the function caught it, and the one the run did not wait
  // for. Catches the raw MCP envelope reaching a function, a server's error or a refusal lost behind a returned value,
  // and a slow server read as a slow function.
  it('a trial names the failed tools, the unanswered one and a rejected write', async () => {
    const answers: (McpAppToolAnswer | Promise<never>)[] = [
      {
        kind: 'result',
        result: {
          content: [{ type: 'text', text: '{"data":{"issues":[1]}}' }],
        },
      },
      {
        kind: 'result',
        result: {
          content: [{ type: 'text', text: 'Unknown field sprnt' }],
          isError: true,
        },
      },
      { kind: 'refused', reason: 'not_read_only' },
      { kind: 'failed', reason: 'transport_failure' },
      new Promise<never>(() => {}),
    ];
    const read: RequestAnswer[] = [];
    const runner: CodeRunner = {
      run: async (request) => {
        const call = (name: string, signal: AbortSignal) =>
          request.onRequest({ op: 'call', id: 1, name, args: {} }, signal);
        const open = new AbortController().signal;
        for (let i = 0; i < 4; i += 1)
          read.push(await call('mcp__jira__search', open));
        await call('store_create', open);
        const stopped = new AbortController();
        void call('mcp__logs__search', stopped.signal);
        stopped.abort();
        return {
          status: 'failed',
          reason: 'timeout',
          text: null,
          line: null,
          output: '',
        };
      },
    };
    const functions = new AppFunctions(
      runner,
      { codeRun: { timeoutMs: 1000, memoryMb: 64 } } as AgentsConfig,
      {} as AppStore,
      {
        callTool: vi.fn(() => Promise.resolve(answers.shift())),
      } as unknown as McpApps,
      () => Promise.resolve(),
      silentLogger(),
    );

    const trial = await functions.trial({
      scope: { appId: 'app-1', viewerId: 'user-1' },
      fn: { name: 'teamData', description: 'Reads issues', code: '' },
      input: {},
      signal: new AbortController().signal,
    });

    expect(read.slice(0, 2)).toEqual([
      { kind: 'value', value: { data: { issues: [1] } } },
      { kind: 'value', value: 'Unknown field sprnt' },
    ]);
    expect(trial).toEqual({
      answer: {
        kind: 'failed',
        reason: 'timeout',
        text: null,
        timeoutSeconds: 1,
      },
      toolFailures: [
        {
          tool: 'mcp__jira__search',
          reason: 'tool_error',
          text: 'Unknown field sprnt',
        },
        { tool: 'mcp__jira__search', reason: 'not_read_only', text: null },
        { tool: 'mcp__jira__search', reason: 'transport_failure', text: null },
      ],
      unansweredTool: 'mcp__logs__search',
      writeRejected: true,
    });
  });
});
