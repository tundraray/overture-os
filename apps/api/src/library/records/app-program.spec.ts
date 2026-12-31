import { describe, expect, it } from 'vitest';

import { appProgramProblems } from './app-program';

const SHELL = 'root = App("Tasks", [list])';

describe('appProgramProblems: a program that would not render or calls an unknown name is refused, each problem names its statement', () => {
  it.each([
    {
      case: 'a valid program with store, function and MCP calls',
      program: [
        'root = App("Tasks", [list, add, errors])',
        'tasks = Query("store_list", {collection: "tasks", orderBy: "createdAt"})',
        'list = RecordList("tasks", tasks, ["title", "owner"], "done")',
        '$title = ""',
        'save = Mutation("store_create", {collection: "tasks", data: {title: $title}})',
        'add = Form([TextField("Title", $title)], Button("Add", Action([@Run(save), @Run(tasks), @Reset($title)])))',
        'stats = Query("countErrors", {service: "api"})',
        'logs = Query("mcp__logs__search", {query: "error"})',
        'errors = Metrics([{label: "Errors", value: stats.total}, {label: "Lines", value: logs.count}])',
      ].join('\n'),
      expected: [],
    },
    {
      case: 'an unknown component',
      program: `${SHELL}\nlist = Kanban("tasks")`,
      expected: [{ statement: 'list', code: 'unknown-component' }],
    },
    {
      case: 'a value of the wrong type',
      program: `${SHELL}\nlist = Progress("Done", "three", 10)`,
      expected: [{ statement: 'list', code: 'type-mismatch' }],
    },
    {
      case: 'a reference to a statement that is not defined',
      program: SHELL,
      expected: [{ statement: 'list', code: 'unresolved' }],
    },
    {
      case: 'a root that is not App',
      program: 'root = Section("Tasks", [list])\nlist = Text("none")',
      expected: [{ statement: 'root', code: 'not-app-root' }],
    },
    {
      case: 'no root statement at all',
      program: 'list = Text("none")',
      expected: [{ statement: null, code: 'no-root' }],
    },
    {
      case: 'an unknown call name',
      program: `${SHELL}\nrows = Query("store_find", {collection: "tasks"})\nlist = RecordList("tasks", rows, ["title"])`,
      expected: [{ statement: 'rows', code: 'unknown-call' }],
    },
    {
      case: 'a function name the version does not have',
      program: `${SHELL}\nrows = Query("listTasks", {})\nlist = RecordList("tasks", rows, ["title"])`,
      expected: [{ statement: 'rows', code: 'unknown-call' }],
    },
    {
      case: 'a call name that is not written as a string',
      program: `${SHELL}\nsave = Mutation($tool, {})\nlist = Button("Save", @Run(save))`,
      expected: [{ statement: 'save', code: 'unknown-call' }],
    },
    {
      case: 'a text cut inside a bracket',
      program: `${SHELL}\nlist = Text("open"`,
      expected: [{ statement: null, code: 'incomplete' }],
    },
  ])('$case', ({ program, expected }) => {
    const problems = appProgramProblems({
      program,
      functionNames: ['countErrors'],
    });

    expect(
      problems.map(({ statement, code }) => ({ statement, code })),
    ).toEqual(expected);

    for (const problem of problems) expect(problem.message).not.toBe('');
  });
});
