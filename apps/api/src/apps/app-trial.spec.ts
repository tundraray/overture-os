import { describe, expect, it } from 'vitest';

import type { AppFunctionTrialAnswer } from '@overture-os/agents';
import type { AppBodyContent } from '@overture-os/contracts';

import {
  changedTrialCalls,
  functionOutcome,
  hasAppError,
  trialCalls,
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
      name: 'a caught refusal of a changing tool after an outside failure',
      trial: { toolFailures: [tool('no_access'), tool('not_read_only')] },
      cause: 'app',
    },
    {
      name: 'no right to the tool',
      trial: { toolFailures: [tool('no_access')] },
      cause: 'external',
    },
    {
      name: 'an exception after a rejected store write',
      trial: { answer: failed('exception'), writeRejected: true },
      cause: 'unclear',
    },
    {
      name: 'an exception',
      trial: { answer: failed('exception') },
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
