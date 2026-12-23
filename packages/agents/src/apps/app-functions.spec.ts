import type { CodeRunner, RequestAnswer } from '@overture-os/code-runner';
import type { Logger } from '@overture-os/common';
import { describe, expect, it, vi } from 'vitest';
import type { AgentsConfig } from '../config';
import type { McpApps } from '../mcp/mcp-apps';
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
        { codeRun: { memoryMb: 64 } } as AgentsConfig,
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

  // Catches: a function of an open app that gets the catalogue of its viewer's tools.
  it.each(['run', 'trial'] as const)(
    'a search of tools is refused in a %s',
    async (mode) => {
      const runner: CodeRunner = {
        run: async (request) => {
          const answer = await request.onRequest(
            { op: 'search', id: 1, query: 'issues' },
            new AbortController().signal,
          );
          return {
            status: 'returned',
            value: JSON.stringify(answer.kind),
            output: '',
          };
        },
      };
      const functions = new AppFunctions(
        runner,
        { codeRun: { memoryMb: 64 } } as AgentsConfig,
        {} as AppStore,
        {} as McpApps,
        () => Promise.resolve(),
        silentLogger(),
      );
      const run = {
        scope: { appId: 'app-1', viewerId: 'user-1' },
        fn: { name: 'find', description: 'Finds tools', code: '' },
        input: {},
        signal: new AbortController().signal,
      };

      const answer =
        mode === 'run'
          ? await functions.run(run)
          : (await functions.trial(run)).answer;

      expect(answer).toEqual({ kind: 'value', value: 'error' });
    },
  );

  // A function reads an MCP answer as a script does, and a trial names a tool that failed under the function even when
  // the function caught it. Catches the raw MCP envelope reaching a function, and a tool's failure read as an error of
  // the function's code, which sends an agent to edit code that is right.
  it('a trial gives the parsed answer and names the tool that failed', async () => {
    const answers = [
      {
        kind: 'result',
        result: {
          content: [{ type: 'text', text: '{"data":{"issues":[1]}}' }],
        },
      },
      { kind: 'failed', reason: 'transport_failure' },
    ];
    const runner: CodeRunner = {
      run: async (request) => {
        const signal = new AbortController().signal;
        const call = () =>
          request.onRequest(
            { op: 'call', id: 1, name: 'mcp__jira__search', args: {} },
            signal,
          );
        const first = await call();
        const second = await call();
        return {
          status: 'returned',
          value: JSON.stringify([
            first.kind === 'value' ? first.value : null,
            second.kind,
          ]),
          output: '',
        };
      },
    };
    const functions = new AppFunctions(
      runner,
      { codeRun: { memoryMb: 64 } } as AgentsConfig,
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

    expect(trial).toEqual({
      answer: { kind: 'value', value: [{ data: { issues: [1] } }, 'error'] },
      toolFailures: [
        { tool: 'mcp__jira__search', reason: 'transport_failure' },
      ],
    });
  });
});
