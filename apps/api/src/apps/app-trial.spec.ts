import type { AppContent } from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import { changedTrialCalls, trialCalls, trialReport } from './app-trial';

const fn = (name: string) => ({
  name,
  description: 'A function',
  code: 'return 1;',
});

// The trial runs the functions the queries call, each with the input its first Query gives it over the variables'
// initial values. Catches a function tried with the wrong input, a writing function tried, and a query that waits for
// another query's result tried without it.
describe('trialCalls', () => {
  it.each<{
    name: string;
    program: string[];
    expected: { name: string; input: Record<string, unknown> | null }[];
  }>([
    {
      name: "a Query's arguments over the initial values of its variables",
      program: [
        '$sprint = "sprint-45"',
        'd = Query("teamData", {sprintName: $sprint, limit: 10}, {})',
        'root = App("Board", [Text(d.title)])',
      ],
      expected: [
        { name: 'teamData', input: { sprintName: 'sprint-45', limit: 10 } },
      ],
    },
    {
      name: "a Query that reads another query's result is not tried",
      program: [
        'a = Query("first", {}, {})',
        'b = Query("second", {id: a.id}, {})',
        'root = App("Board", [Text(a.title), Text(b.title)])',
      ],
      expected: [
        { name: 'first', input: {} },
        { name: 'second', input: null },
      ],
    },
    {
      name: 'a function only a Mutation calls is not tried',
      program: [
        'save = Mutation("addTask", {title: "x"})',
        'root = App("Board", [Button("Add", Action([@Run(save)]))])',
      ],
      expected: [],
    },
  ])('$name', ({ program, expected }) => {
    const functionNames = [
      ...new Set(
        program.flatMap((line) =>
          [...line.matchAll(/(?:Query|Mutation)\("(\w+)"/g)].map((m) => m[1]),
        ),
      ),
    ];
    const content: AppContent = {
      program: program.join('\n'),
      functions: functionNames.map(fn),
    };

    expect(
      trialCalls(content).map((call) => ({
        name: call.fn.name,
        input: call.input,
      })),
    ).toEqual(expected);
  });
});

// The model reads a failure and an empty list in the trial's report, so a function that misreads a tool's answer
// shows before the user opens the app.
describe('trialReport', () => {
  it('names a failure and an empty list', () => {
    const report = trialReport([
      {
        name: 'teamData',
        outcome: {
          kind: 'failed',
          text: "exception: Cannot read properties of undefined (reading 'nodes')",
        },
      },
      {
        name: 'sprints',
        outcome: { kind: 'value', value: { options: [], total: 0 } },
      },
    ]);

    expect(report).toContain(
      "- teamData FAILED: exception: Cannot read properties of undefined (reading 'nodes')",
    );
    expect(report).toContain(
      '- sprints returned {options: [] (empty), total: 0}',
    );
  });
});

// An edit tries only what it changed, so an agent polishing the layout does not call the tools again on each save.
// Catches every save of an edit calling the app's tools.
describe('changedTrialCalls', () => {
  const content = (code: string, sprint: string): AppContent => ({
    program: [
      `$sprint = "${sprint}"`,
      'd = Query("teamData", {sprintName: $sprint}, {})',
      'root = App("Board", [Text(d.title)])',
    ].join('\n'),
    functions: [{ ...fn('teamData'), code }],
  });

  it.each([
    {
      name: 'the layout alone changed',
      code: 'return 1;',
      sprint: 's1',
      tried: [],
    },
    {
      name: 'the code changed',
      code: 'return 2;',
      sprint: 's1',
      tried: ['teamData'],
    },
    {
      name: 'the input changed',
      code: 'return 1;',
      sprint: 's2',
      tried: ['teamData'],
    },
  ])('$name', ({ code, sprint, tried }) => {
    const current = trialCalls(content('return 1;', 's1'));

    expect(
      changedTrialCalls(trialCalls(content(code, sprint)), current).map(
        (call) => call.fn.name,
      ),
    ).toEqual(tried);
  });
});

// A tool's failure is not an error of the code: the report tells the agent to stop rather than edit.
describe('trialReport after a tool failed', () => {
  it('tells the agent not to edit the app', () => {
    const report = trialReport([
      {
        name: 'teamData',
        outcome: {
          kind: 'tool_failed',
          failures: [
            {
              tool: 'mcp__atlassian__searchJiraIssuesUsingJql',
              reason: 'transport_failure',
            },
          ],
        },
      },
    ]);

    expect(report).toContain(
      '- teamData: the tool failed under it: mcp__atlassian__searchJiraIssuesUsingJql (transport_failure)',
    );
    expect(report).toContain(
      'this is not an error in your code. Do not edit the app for it',
    );
  });
});
