import { describe, expect, it } from 'vitest';

import type { AppFunctionTrialAnswer } from '@overture-os/agents';
import type { AppBodyContent } from '@overture-os/contracts';

import {
  changedTrialCalls,
  functionOutcome,
  hasAppError,
  resendEdit,
  toolsFailed,
  trialCalls,
  trialReport,
} from './app-trial';

const fn = (name: string) => ({
  name,
  description: 'A function',
  code: 'return 1;',
});

// The trial runs the calls the queries make, each with its arguments over the variables' initial values. Catches a call
// tried with the wrong input or twice, a writing call tried, and a query that waits for another's result tried
// without it.
describe('trialCalls', () => {
  it.each([
    {
      name: "a Query's arguments over the initial values of its variables",
      program: [
        '$sprint = "sprint-45"',
        'd = Query("teamData", {sprintName: $sprint, limit: 10}, {})',
        'root = App("Board", [Text(d.title)])',
      ],
      expected: [
        ['d', 'teamData', { sprintName: 'sprint-45', limit: 10 }] as const,
      ],
    },
    {
      name: "a Query that reads another query's result waits for it",
      program: [
        'a = Query("teamData", {}, {})',
        'b = Query("addTask", {id: a.id}, {})',
        'root = App("Board", [Text(a.title), Text(b.title)])',
      ],
      expected: [['a', 'teamData', {}] as const, ['b', 'addTask', 'waits']],
    },
    {
      name: 'equal calls of two queries are one, another input is another call',
      program: [
        'a = Query("mcp__jira__search", {jql: "x"}, {})',
        'b = Query("mcp__jira__search", {jql: "x"}, {})',
        'c = Query("mcp__jira__search", {jql: "y"}, {})',
        'root = App("Board", [Text(a.t), Text(b.t), Text(c.t)])',
      ],
      expected: [
        ['a', 'mcp__jira__search', { jql: 'x' }] as const,
        ['c', 'mcp__jira__search', { jql: 'y' }],
      ],
    },
    {
      name: 'a Mutation and a store read are not tried',
      program: [
        'save = Mutation("addTask", {title: "x"})',
        'tasks = Query("store_list", {collection: "tasks"})',
        'root = App("Board", [Text(tasks.title), Button("Add", Action([@Run(save)]))])',
      ],
      expected: [],
    },
  ])('$name', ({ program, expected }) => {
    const content: AppBodyContent = {
      program: program.join('\n'),
      functions: [fn('teamData'), fn('addTask')],
      actions: [],
    };

    expect(
      trialCalls(content).map(({ statement, name, args }) => [
        statement,
        name,
        args.kind === 'ready' ? args.input : 'waits',
      ]),
    ).toEqual(expected);
  });
});

// An edit tries only what it changed, so an agent polishing the layout does not call the tools again on each save.
// Catches every save of an edit calling the app's tools.
describe('changedTrialCalls', () => {
  const content = ({
    code = 'return 1;',
    sprint = 's1',
    jql = 'x',
    title = 'Board',
  }): AppBodyContent => ({
    program: [
      `$sprint = "${sprint}"`,
      'd = Query("teamData", {sprintName: $sprint}, {})',
      `j = Query("mcp__jira__search", {jql: "${jql}"}, {})`,
      `root = App("${title}", [Text(d.title), Text(j.title)])`,
    ].join('\n'),
    functions: [{ ...fn('teamData'), code }],
    actions: [],
  });

  it.each([
    { name: 'the layout alone', edit: { title: 'Team' }, tried: [] },
    {
      name: "a function's code",
      edit: { code: 'return 2;' },
      tried: ['teamData'],
    },
    {
      name: "a function's input",
      edit: { sprint: 's2' },
      tried: ['teamData'],
    },
    {
      name: "a direct query's arguments",
      edit: { jql: 'y' },
      tried: ['mcp__jira__search'],
    },
  ])('$name changed', ({ edit, tried }) => {
    expect(
      changedTrialCalls(trialCalls(content(edit)), trialCalls(content({}))).map(
        (call) => call.name,
      ),
    ).toEqual(tried);
  });
});

// Only an error of the app stops an edit. Catches an edit stopped by a cause outside the app or an unclear one, and an
// error of the app that passes because the function's code caught it.
describe('functionOutcome', () => {
  const failed = (
    reason: 'exception' | 'timeout' | 'memory' | 'crashed',
  ): AppFunctionTrialAnswer['answer'] => ({
    kind: 'failed',
    reason,
    text: null,
    timeoutSeconds: 30,
  });

  const returned = { kind: 'value', value: 1 } as const;

  const tool = (
    reason: AppFunctionTrialAnswer['toolFailures'][number]['reason'],
  ) => ({ tool: 'mcp__jira__search', reason, text: null });

  it.each<{
    name: string;
    trial: Partial<AppFunctionTrialAnswer>;
    cause: 'app' | 'external' | 'unclear' | null;
  }>([
    { name: 'a returned value', trial: {}, cause: null },
    {
      name: "a caught server's error",
      trial: { toolFailures: [tool('tool_error')] },
      cause: 'app',
    },
    {
      name: 'a caught refusal of a changing tool after an outside failure',
      trial: { toolFailures: [tool('no_access'), tool('not_read_only')] },
      cause: 'app',
    },
    {
      name: 'an exception after no sign-in',
      trial: {
        answer: failed('exception'),
        toolFailures: [tool('auth_required')],
      },
      cause: 'external',
    },
    {
      name: 'a server that did not answer',
      trial: { toolFailures: [tool('transport_failure')] },
      cause: 'external',
    },
    {
      name: 'no right to the tool',
      trial: { toolFailures: [tool('no_access')] },
      cause: 'external',
    },
    {
      name: 'the time limit while waiting for a tool',
      trial: {
        answer: failed('timeout'),
        unansweredTool: 'mcp__jira__search',
      },
      cause: 'unclear',
    },
    {
      name: 'an exception after a rejected store write',
      trial: { answer: failed('exception'), writeRejected: true },
      cause: 'unclear',
    },
    {
      name: 'a broken sandbox',
      trial: { answer: failed('crashed') },
      cause: 'unclear',
    },
    {
      name: 'an exception',
      trial: { answer: failed('exception') },
      cause: 'app',
    },
    {
      name: 'the time limit in its own code',
      trial: { answer: failed('timeout') },
      cause: 'app',
    },
    {
      name: 'the memory limit after a rejected store write',
      trial: { answer: failed('memory'), writeRejected: true },
      cause: 'app',
    },
  ])('$name: $cause', ({ trial, cause }) => {
    const outcome = functionOutcome({
      answer: returned,
      toolFailures: [],
      unansweredTool: null,
      writeRejected: false,
      ...trial,
    });

    expect(outcome.kind === 'failed' ? outcome.cause : null).toBe(cause);

    expect(
      hasAppError([{ statement: 'd', name: 'f', emptyArguments: [], outcome }]),
    ).toBe(cause === 'app');
  });
});

// The model reads each call's failure and what to do about it. Catches a server's text lost, an agent told to edit the
// app for a cause outside it, and one told the app is ready after a failure.
describe('trialReport', () => {
  it('a refused edit names the call to fix, the open version and the call to leave alone', () => {
    const report = trialReport(
      [
        {
          statement: 'issues',
          name: 'mcp__jira__search',
          emptyArguments: [],
          outcome: toolsFailed([
            {
              tool: 'mcp__jira__search',
              reason: 'tool_error',
              text: 'Unknown field sprnt',
            },
          ]),
        },
        {
          statement: 'logs',
          name: 'mcp__logs__serch',
          emptyArguments: [],
          outcome: toolsFailed([
            { tool: 'mcp__logs__serch', reason: 'no_access', text: null },
          ]),
        },
      ],
      resendEdit(3),
    );

    expect(report).toContain(
      '- issues (mcp__jira__search) FAILED, an error of the app: mcp__jira__search tool_error: Unknown field sprnt',
    );

    expect(report).toContain('the edit is not saved, version 3 stays open');
    expect(report).toContain('send the whole edit again');

    expect(report).toContain(
      '- logs (mcp__logs__serch) gave no data, a cause outside the app: mcp__logs__serch no_access',
    );

    expect(report).toContain('do not change the app for these calls');
    expect(report).toContain("no_access: check the tool's name");
    expect(report).not.toContain('the app is ready');
  });

  it('a passed trial shows an empty list and ends the edits', () => {
    const report = trialReport(
      [
        {
          statement: 's',
          name: 'sprints',
          emptyArguments: [],
          outcome: { kind: 'value', value: { options: [], total: 0 } },
        },
      ],
      resendEdit(3),
    );

    expect(report).toContain(
      '- s (sprints) returned {options: [] (empty), total: 0}',
    );

    expect(report).toContain('the app is ready');
    expect(report).not.toContain('the edit is not saved');
  });

  it.each([
    {
      name: "an error of the app names the arguments its variables' initial values left empty",
      reason: 'tool_error' as const,
      line: '- d (mcp__jira__search) FAILED, an error of the app: mcp__jira__search tool_error. The initial values of the variables left these arguments empty: jql ($jql), ids. Give each variable an initial value the call works with, or make the call accept an empty one',
    },
    {
      name: 'a cause outside the app says nothing of them',
      reason: 'transport_failure' as const,
      line: '- d (mcp__jira__search) gave no data, a cause outside the app: mcp__jira__search transport_failure',
    },
  ])('$name', ({ reason, line }) => {
    const [call] = trialCalls({
      program: [
        '$jql = ""',
        '$ids = []',
        '$limit = 10',
        'd = Query("mcp__jira__search", {jql: $jql, ids: $limit > 5 ? $ids : [1], limit: $limit, note: ""}, {})',
        'root = App("Board", [Text(d.title)])',
      ].join('\n'),
      functions: [],
      actions: [],
    });

    const report = trialReport(
      [
        {
          ...call,
          outcome: toolsFailed([{ tool: call.name, reason, text: null }]),
        },
      ],
      resendEdit(3),
    );

    expect(report.split('\n')).toContain(line);
  });
});
