import {
  type DelegationCall,
  type DelegationDecision,
  type DelegationInput,
  decideDelegations,
  resultTable,
  type SubagentEnd,
  subagentEnd,
} from './delegation-rules';

const TEAM = [
  { name: 'gather', maxRuns: 20 },
  { name: 'answer', maxRuns: 1 },
  { name: 'general-purpose', maxRuns: 20 },
];

const INPUT: DelegationInput = {
  calls: [],
  team: TEAM,
  singleRuns: new Map(),
  childTooDeep: false,
  visibleFiles: [],
};

function call(callId: string, args: DelegationCall['args']): DelegationCall {
  return {
    call: {
      callId,
      origin: { kind: 'model' },
      answerSeq: 2,
      position: 0,
      tool: 'task',
      server: null,
      args,
      state: 'requested',
      sentAt: null,
      delegation: null,
      result: null,
    },
    args,
  };
}

const items = (count: number) =>
  Array.from({ length: count }, (_, index) => `item ${index + 1}`);

/**
 * The decision as lines: `callId accepted <name> [as <member>] <form> <tasks>` or
 * `callId <reason>: <text>`; `as` only when the run's name is not the member's.
 */
function lines(decision: DelegationDecision): string[] {
  return [
    ...decision.accepted.map(
      (accepted) =>
        `${accepted.call.callId} accepted ${accepted.name}${
          accepted.name === accepted.subagent ? '' : ` as ${accepted.subagent}`
        } ${accepted.form.kind} ${
          accepted.form.kind === 'single' ? 1 : accepted.form.items.length
        }`,
    ),
    ...decision.refused.map(
      (refused) => `${refused.call.callId} ${refused.reason}: ${refused.text}`,
    ),
  ];
}

// UC-7 (AC-18.4, AC-19.4, DC-2): every wrong call of an answer is refused with its field and rule and starts
// nothing; UC-8 (AC-19.3): list items never spend maxRuns. A wrong rule here starts subagents the user did not
// ask for, or a list that never runs.
describe('the task calls of one answer are refused with field and rule, or accepted', () => {
  it.each<[string, Partial<DelegationInput>, string[]]>([
    // data-model DC-26 (KD-5, rule 2): a name outside the team starts general-purpose under that name instead of a
    // refusal, and its runs count in the limit of general-purpose.
    [
      'a name outside the team starts general-purpose under that name',
      {
        calls: [call('c1', { subagentType: 'review', description: 'Check' })],
      },
      ['c1 accepted review as general-purpose single 1'],
    ],
    [
      'temporary subagents spend the runs of general-purpose',
      {
        singleRuns: new Map([
          ['general-purpose', 18],
          ['review', 1],
        ]),
        calls: [
          call('c1', { subagentType: 'audit', description: 'Check' }),
          call('c2', {
            subagentType: 'general-purpose',
            description: 'Do it',
          }),
        ],
      },
      [
        'c1 accepted audit as general-purpose single 1',
        'c2 run_limit: subagentType: general-purpose got 20 single assignments, the most it may get (20); give the work to another subagent.',
      ],
    ],
    [
      'a list of 101 items is refused with the limit and the count',
      {
        calls: [
          call('c1', {
            subagentType: 'gather',
            instruction: 'Collect',
            items: items(101),
          }),
        ],
      },
      [
        'c1 invalid_arguments: items: 101 items, more than the limit of 100 items in one call.',
      ],
    ],
    [
      'an empty list is refused',
      {
        calls: [
          call('c1', {
            subagentType: 'gather',
            instruction: 'Collect',
            items: [],
          }),
        ],
      },
      ['c1 invalid_arguments: items: the list is empty.'],
    ],
    [
      'mixed forms are refused',
      {
        calls: [
          call('c1', {
            subagentType: 'gather',
            description: 'Collect',
            instruction: 'Collect',
            items: ['a'],
          }),
        ],
      },
      [
        'c1 invalid_arguments: description: give either description for one assignment, or instruction with items for a list, not both.',
      ],
    ],
    [
      'no form is refused',
      { calls: [call('c1', { subagentType: 'gather' })] },
      [
        'c1 invalid_arguments: description: give description for one assignment, or instruction with items for a list.',
      ],
    ],
    [
      'the second single call over maxRuns in one answer is refused with the limit',
      {
        calls: [
          call('c1', { subagentType: 'answer', description: 'Answer' }),
          call('c2', { subagentType: 'answer', description: 'Answer again' }),
        ],
      },
      [
        'c1 accepted answer single 1',
        'c2 run_limit: subagentType: answer got 1 single assignments, the most it may get (1); give the work to another subagent.',
      ],
    ],
    [
      'two calls of the answer over 100 subagents together: the second is refused',
      {
        calls: [
          call('c1', {
            subagentType: 'gather',
            instruction: 'Collect',
            items: items(60),
          }),
          call('c2', {
            subagentType: 'gather',
            instruction: 'Check',
            items: items(60),
          }),
        ],
      },
      [
        'c1 accepted gather list 60',
        'c2 invalid_arguments: items: the task calls of one answer start at most 100 subagents together; this one would make 120.',
      ],
    ],
    [
      'a subagent past the depth limit is refused',
      {
        childTooDeep: true,
        calls: [call('c1', { subagentType: 'gather', description: 'Collect' })],
      },
      ['c1 depth_limit: A subagent here would be deeper than agents may go.'],
    ],
    [
      'a single call and general-purpose are accepted',
      {
        calls: [
          call('c1', {
            subagentType: 'gather',
            description: 'Collect',
          }),
          call('c2', {
            subagentType: 'general-purpose',
            description: 'Do it',
          }),
        ],
      },
      ['c1 accepted gather single 1', 'c2 accepted general-purpose single 1'],
    ],
    // UC-8, AC-19.3: more items than maxRuns start, and the single run stays unspent.
    [
      'a list and a single call to a subagent with maxRuns 1 in one answer are both accepted',
      {
        calls: [
          call('c1', {
            subagentType: 'answer',
            instruction: 'Collect',
            items: items(3),
          }),
          call('c2', { subagentType: 'answer', description: 'Answer' }),
        ],
      },
      ['c1 accepted answer list 3', 'c2 accepted answer single 1'],
    ],
    [
      'after 20 single runs a list to the same subagent is still accepted',
      {
        singleRuns: new Map([['gather', 20]]),
        calls: [
          call('c1', {
            subagentType: 'gather',
            instruction: 'Collect',
            items: items(3),
          }),
        ],
      },
      ['c1 accepted gather list 3'],
    ],
  ])('%s', (_, overrides, expected) => {
    expect(lines(decideDelegations({ ...INPUT, ...overrides }))).toEqual(
      expected,
    );
  });
});

// data-model design-runtime.md, the `task` tool contract, KD-2, KD-6: a sent call closes from the
// `child_finished` its step delivers. A defect here closes a running subagent as failed, drops the failure's text
// the model decides on, or hands the model a failure text past 1 000 characters.
describe('a subagent of a closing task call', () => {
  const CHILD = '00000000-0000-4000-8000-000000000001';
  it.each<[string, Parameters<typeof subagentEnd>[0], SubagentEnd]>([
    [
      'completed gives its report',
      {
        taskId: CHILD,
        status: 'completed',
        result: { report: 'summary', document: null },
        durationMs: 5,
      },
      { status: 'completed', answer: 'summary', line: null },
    ],
    [
      'failed gives its reason and its failure text',
      {
        taskId: CHILD,
        status: 'failed',
        failure: { reason: 'model_error', message: 'provider answered 529' },
        durationMs: 5,
      },
      {
        status: 'failed',
        answer: null,
        line: 'The subagent failed: model_error: provider answered 529.',
      },
    ],
    [
      'failed with a long text gives its first 1 000 characters',
      {
        taskId: CHILD,
        status: 'failed',
        failure: { reason: 'handler_error', message: 'x'.repeat(1_500) },
        durationMs: 5,
      },
      {
        status: 'failed',
        answer: null,
        line: `The subagent failed: handler_error: ${'x'.repeat(1_000)}.`,
      },
    ],
    [
      'stopped says so',
      { taskId: CHILD, status: 'stopped', durationMs: 5 },
      { status: 'stopped', answer: null, line: 'The subagent was stopped.' },
    ],
    [
      'without a child_finished in the step is still running',
      undefined,
      {
        status: 'running',
        answer: null,
        line: 'The subagent is still running; its report will arrive as a message.',
      },
    ],
  ])('%s', (_name, finished, expected) => {
    expect(subagentEnd(finished)).toEqual(expected);
  });
});

// KD-5, UC-2 (AC-19.2, DC-3 at the lowest level): a long table keeps every row and cuts the answers to an equal
// share within the limit, and its last line names the call whose full table read_tool_result reads.
describe('the table of a list delegation', () => {
  const rows = [
    {
      item: 'Moscow',
      status: 'completed' as const,
      answer: 'a'.repeat(300),
      line: null,
    },
    {
      item: 'Kazan',
      status: 'failed' as const,
      answer: null,
      line: 'turn_limit',
    },
    {
      item: 'Tver',
      status: 'running' as const,
      answer: null,
      line: 'still running',
    },
  ];

  it('fits whole under the limit', () => {
    const table = resultTable({
      rows,
      answerFields: [],
      callId: 'call-1',
      maxChars: 20_000,
    });

    expect(table.cut).toBe(false);
    expect(table.text.split('\n')).toEqual([
      '| # | Item | Status | Answer or reason |',
      '| --- | --- | --- | --- |',
      `| 1 | Moscow | completed | ${'a'.repeat(300)} |`,
      '| 2 | Kazan | failed | turn_limit |',
      '| 3 | Tver | running | still running |',
    ]);
  });

  it('is cut within the limit, every row kept, the full one named by the call', () => {
    const table = resultTable({
      rows,
      answerFields: [],
      callId: 'call-1',
      maxChars: 300,
    });
    const text = table.text.split('\n');

    expect(table.cut).toBe(true);
    expect(table.text.length).toBeLessThanOrEqual(300);
    expect(
      text.slice(2, 5).map((row) => row.split(' | ').slice(0, 3).join(' | ')),
    ).toEqual([
      '| 1 | Moscow | completed',
      '| 2 | Kazan | failed',
      '| 3 | Tver | running',
    ]);
    expect(text.at(-1)).toBe(
      'The table is cut to 300 characters: each answer is shortened. Read the full table with read_tool_result (callId "call-1").',
    );
    expect(table.full).toContain('a'.repeat(300));
  });

  it('puts each answer field in its column and the reason of a failed row in its own', () => {
    const table = resultTable({
      rows: [
        {
          item: 'Moscow',
          status: 'completed',
          answer: '{"finding":"growth","sources":"logs"}',
          line: null,
        },
        {
          item: 'Kazan',
          status: 'failed',
          answer: null,
          line: 'turn_limit',
        },
      ],
      answerFields: ['finding', 'sources'],
      callId: 'call-1',
      maxChars: 20_000,
    });

    expect(table.text.split('\n')).toEqual([
      '| # | Item | Status | finding | sources | Reason |',
      '| --- | --- | --- | --- | --- | --- |',
      '| 1 | Moscow | completed | growth | logs |  |',
      '| 2 | Kazan | failed |  |  | turn_limit |',
    ]);
  });
});
