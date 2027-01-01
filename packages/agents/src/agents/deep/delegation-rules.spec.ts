import {
  decideDelegations,
  type DelegationCall,
  type DelegationDecision,
  type DelegationInput,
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

describe('the task calls of one answer are refused with field and rule, or accepted', () => {
  it.each<[string, Partial<DelegationInput>, string[]]>([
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
    // more items than maxRuns start, and the single run stays unspent.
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
