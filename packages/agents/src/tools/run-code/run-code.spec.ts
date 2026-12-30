import type {
  CodeRunner,
  FailReason,
  RunOutcome,
  RunRequest,
} from '@overture-os/code-runner';
import { createLogger } from '@overture-os/common';
import type { SkillScript } from '@overture-os/contracts';
import type {
  CodeCallsRepository,
  SettingsRepository,
  ToolResultsRepository,
} from '@overture-os/db';

import type { AgentsConfig } from '../../config';
import type { ConversationFiles } from '../../files/conversation-files';
import type { CallRecords } from '../../session/call-records';
import type { CodeCalls } from '../code-call';
import type { OutsideAgentTool, OutsideToolInput, ToolCaller } from '../tool';
import type { McpSessionTool, ToolRegistry } from '../tool-registry';

import { BackgroundRuns } from './background-runs';
import { confirmedCallsOf, outcomeOfRun, RunCodeTool } from './run-code';
import { runTexts } from './run-texts';

const TEXTS = runTexts({
  timeoutMs: 30000,
  memoryMb: 512,
  maxToolCalls: 50,
  maxConcurrentPerUser: 2,
  resultMaxBytes: 16384,
});

function returned(value: string | null): RunOutcome {
  return { status: 'returned', value, output: 'printed' };
}

function failed(
  reason: FailReason,
  text: string | null,
  line: number | null,
): RunOutcome {
  return { status: 'failed', reason, text, line, output: 'printed' };
}

// DC-2, DC-13, «Error handling»: what the model gets for each value and each failure of a run.
describe("a run outcome becomes the model's outcome", () => {
  it.each([
    [
      'a string as it is',
      returned('"12 errors"'),
      'success',
      '12 errors',
      'printed',
      '12 errors',
    ],
    ['undefined as empty', returned(null), 'empty', '', 'printed', undefined],
    ['an empty string as empty', returned('""'), 'empty', '', 'printed', ''],
    ['an empty array as empty', returned('[]'), 'empty', '[]', 'printed', []],
    ['a number as its JSON', returned('42'), 'success', '42', 'printed', 42],
    [
      'an object as its JSON',
      returned('{"api":3}'),
      'success',
      '{"api":3}',
      'printed',
      { api: 3 },
    ],
    [
      'a result that is not JSON as a broken protocol',
      returned('{oops'),
      'tool_error',
      'the executor broke the protocol',
      null,
      undefined,
    ],
    [
      'a syntax error with its message and line',
      failed('syntax', 'SyntaxError: unexpected token', 3),
      'tool_error',
      'syntax error: SyntaxError: unexpected token; line 3',
      null,
      undefined,
    ],
    [
      'an exception with its message and line',
      failed('exception', 'TypeError: x is not a function', 5),
      'tool_error',
      'exception: TypeError: x is not a function; line 5',
      null,
      undefined,
    ],
    [
      'a timeout',
      failed('timeout', null, null),
      'tool_error',
      'time limit exceeded (30 s)',
      null,
      undefined,
    ],
    [
      'a memory limit with a line',
      failed('memory', null, 7),
      'tool_error',
      'memory limit exceeded (512 MB); line 7',
      null,
      undefined,
    ],
  ] as const)(
    'gives %s',
    (_case, outcome, expectedOutcome, text, output, value) => {
      expect(outcomeOfRun(outcome, TEXTS)).toEqual({
        kind: 'done',
        outcome: expectedOutcome,
        text,
        output,
        value,
      });
    },
  );
});

// DC-16, KD-10: a confirmed write run calls only the tools of the decided request's list.
describe('a confirmed write run takes its tools only from the decided request', () => {
  it.each([
    [
      'the entries of a list by the schema',
      {
        canCall: [
          { name: 'mcp__backoffice__create_incident_note', changes: true },
          { name: 'mcp__logs__search_logs', changes: false },
        ],
      },
      {
        ok: true,
        canCall: [
          { name: 'mcp__backoffice__create_incident_note', changes: true },
          { name: 'mcp__logs__search_logs', changes: false },
        ],
      },
    ],
    ['no tools from an empty list', { canCall: [] }, { ok: true, canCall: [] }],
    [
      'an error when the request has no content',
      undefined,
      {
        ok: false,
        text: 'the decided request has no list of tools the script may call',
      },
    ],
    [
      'an error when canCall is not an array',
      { canCall: 'mcp__logs__search_logs' },
      {
        ok: false,
        text: 'the decided request has no list of tools the script may call',
      },
    ],
  ] as const)('gives %s', (_case, confirmed, expected) => {
    expect(confirmedCallsOf(confirmed)).toEqual(expected);
  });
});

/** The only tool the owner may use now. */
const ALLOWED_TOOL = {
  kind: 'external',
  name: 'mcp__logs__search',
  description: 'Search log lines',
  inputSchema: { type: 'object' },
  mcp: { server: 'logs', tool: 'search', readOnly: true },
  serverNote: '',
} as McpSessionTool;

/** A script tool over a code runner whose every run ends as `end` says; it counts the runs. */
function scriptRun(
  script: SkillScript,
  end:
    string | null | ((request: RunRequest) => RunOutcome | Promise<RunOutcome>),
  guard: OutsideToolInput<unknown>['guard'] = async (work) => ({
    outcome: 'committed',
    value: await work(),
  }),
) {
  const runs: unknown[] = [];
  /** The numbers of the calls that got an audit row. */
  const calls: number[] = [];
  const codeRunner: CodeRunner = {
    run: async (request) => {
      runs.push(request.input);
      return typeof end === 'function'
        ? end(request)
        : { status: 'returned', value: end, output: '' };
    },
  };
  const tool = new RunCodeTool(
    codeRunner,
    { markIntent: async () => true } as unknown as CallRecords,
    {
      open: async ({ seq }: { seq: number }) => calls.push(seq),
      close: async () => {},
    } as unknown as CodeCallsRepository,
    {} as ToolResultsRepository,
    {
      read: async () => ({
        value: {
          storeFromChars: 1_000,
          previewChars: 200,
          readMaxTokens: 25_000,
        },
      }),
    } as unknown as SettingsRepository,
    {
      toolsFor: async () => ({ tools: [ALLOWED_TOOL], connectable: [] }),
    } as unknown as ToolRegistry,
    {
      call: async () => ({ kind: 'done', outcome: 'empty', text: '' }),
    } as unknown as CodeCalls,
    {
      codeRun: {
        timeoutMs: 30000,
        memoryMb: 512,
        maxToolCalls: 50,
        maxConcurrent: 2,
        maxConcurrentPerUser: 2,
        resultMaxBytes: 16384,
        budgets: {},
      },
    } as unknown as Pick<AgentsConfig, 'codeRun'>,
    (text) => text.replaceAll('s3cret', '[redacted]'),
    {} as ConversationFiles,
    new BackgroundRuns(),
    { holdChangeOf: async () => false },
  );
  const scriptTool = tool.scriptTool(
    script,
    'script__collect',
  ) as OutsideAgentTool<{ input?: unknown }>;
  return {
    runs,
    calls,
    confirmation: scriptTool.confirmation,
    call: (input: unknown) =>
      scriptTool.execute({
        args: { input },
        caller: {
          agentId: 'agent',
          ownerId: 'owner',
          servers: [],
          run: { version: { number: 1 } },
        } as unknown as ToolCaller,
        callId: 'call',
        signal: new AbortController().signal,
        logger: createLogger({ sinks: [], minLevel: 'error' }),
        guard,
        toEnd: true,
        deadline: Number.MAX_SAFE_INTEGER,
        yieldSlot: () => {},
        confirmed: { canCall: [] },
      }),
  };
}

const typed = (
  name: string,
  type: 'string' | 'number' | 'boolean' | 'json',
) => ({ name, description: name, type });

const SCRIPT: SkillScript = {
  name: 'collect',
  description: 'Collect the logs.',
  inputFields: [
    typed('customer', 'string'),
    typed('days', 'number'),
    typed('full', 'boolean'),
    typed('filter', 'json'),
  ],
  outputFields: [typed('count', 'number')],
  code: 'return { count: 1 };',
  class: 'read',
};

const INPUT = {
  customer: 'acme',
  days: 7,
  full: true,
  filter: { level: 'error' },
};

// The script of a skill another user wrote reaches the card only this way: the call's arguments do not hold it.
it("a write script's confirmation carries its description and code", () => {
  const { confirmation } = scriptRun({ ...SCRIPT, class: 'write' }, null);

  expect(confirmation?.content?.({ input: INPUT }, [])).toEqual({
    canCall: [],
    script: { description: 'Collect the logs.', code: 'return { count: 1 };' },
  });
});

// The script's fields are checked by the one code run: a wrong input never runs the code, a wrong result is the
// call's error, and both name the field.
describe("a script's input and result are checked against its fields", () => {
  it.each<
    [
      string,
      SkillScript,
      unknown,
      string | null,
      Record<string, unknown>,
      number,
    ]
  >([
    [
      'refuses a missing input field before the code runs',
      SCRIPT,
      { days: 7, full: true, filter: {} },
      '{"count":1}',
      {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: 'the input field customer is missing or not of type string',
      },
      0,
    ],
    [
      'refuses a string field given a number',
      SCRIPT,
      { ...INPUT, customer: 5 },
      '{"count":1}',
      {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: 'the input field customer is missing or not of type string',
      },
      0,
    ],
    [
      'refuses a number field given a string',
      SCRIPT,
      { ...INPUT, days: '7' },
      '{"count":1}',
      {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: 'the input field days is missing or not of type number',
      },
      0,
    ],
    [
      'refuses a boolean field given a string',
      SCRIPT,
      { ...INPUT, full: 'yes' },
      '{"count":1}',
      {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: 'the input field full is missing or not of type boolean',
      },
      0,
    ],
    [
      'refuses a missing json field',
      SCRIPT,
      { customer: 'acme', days: 7, full: true },
      '{"count":1}',
      {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: 'the input field filter is missing or not of type json',
      },
      0,
    ],
    [
      'refuses an input that is not an object',
      SCRIPT,
      'acme',
      '{"count":1}',
      {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: "the input is not an object of the script's input fields",
      },
      0,
    ],
    [
      'passes an extra input field',
      SCRIPT,
      { ...INPUT, extra: 'kept' },
      '{"count":1}',
      { kind: 'done', outcome: 'success', text: '{"count":1}' },
      1,
    ],
    [
      'does not check the input of a script without input fields',
      { ...SCRIPT, inputFields: [] },
      'anything',
      '{"count":1}',
      { kind: 'done', outcome: 'success', text: '{"count":1}' },
      1,
    ],
    [
      'fails a result without a result field',
      SCRIPT,
      INPUT,
      '{"total":1}',
      {
        kind: 'done',
        outcome: 'tool_error',
        text: 'the result field count is missing or not of type number',
      },
      1,
    ],
    [
      'fails an empty result of a script with result fields',
      SCRIPT,
      INPUT,
      null,
      {
        kind: 'done',
        outcome: 'tool_error',
        text: "the result is not an object of the script's result fields",
      },
      1,
    ],
    [
      'passes any result of a script without result fields',
      { ...SCRIPT, outputFields: null },
      INPUT,
      '"done"',
      { kind: 'done', outcome: 'success', text: 'done' },
      1,
    ],
  ])('%s', async (_case, script, input, value, expected, runs) => {
    const run = scriptRun(script, value);

    const result = await run.call(input);

    expect(result).toEqual(expect.objectContaining(expected));
    expect(run.runs).toHaveLength(runs);
  });
});

// Catches: a large result the model gets whole or loses, and a secret of it that reaches the store or the model.
it('a result over the threshold reaches the model as the wrapper and is stored whole, its secrets masked', async () => {
  const run = scriptRun(
    { ...SCRIPT, outputFields: null },
    JSON.stringify({ token: 's3cret', log: 'x'.repeat(2_000) }),
  );

  const result = await run.call(INPUT);

  const value = { token: '[redacted]', log: 'x'.repeat(2_000) };
  expect(result).toMatchObject({
    kind: 'done',
    outcome: 'success',
    text: expect.stringMatching(
      /^\[stored result\] Output too large: \d+ characters\. .+ callId "call"\.\n.+\n\{"token":"\[redacted\]"/,
    ),
    stored: {
      value,
      text: `{"token":"[redacted]","log":"${'x'.repeat(2_000)}"}`,
    },
  });
});

// Catches: a run over a limit that starts anyway or reads as a failed script, and a text that names the other limit.
describe('a run without a free place is refused and the script does not run', () => {
  const REFUSED = { kind: 'refused', reason: 'code_run_limit' };

  it("the user's third run at once, until one of his runs ends", async () => {
    const ends: ((outcome: RunOutcome) => void)[] = [];
    const run = scriptRun(
      { ...SCRIPT, outputFields: null },
      () => new Promise<RunOutcome>((resolve) => ends.push(resolve)),
    );
    const first = run.call(INPUT);
    const second = run.call(INPUT);
    await vi.waitFor(() => expect(run.runs).toHaveLength(2));

    expect(await run.call(INPUT)).toEqual({
      ...REFUSED,
      text: 'concurrent run limit exceeded (2)',
    });
    expect(run.runs).toHaveLength(2);

    ends[0]?.(failed('crashed', null, null));
    await first;
    const afterFree = run.call(INPUT);
    await vi.waitFor(() => expect(run.runs).toHaveLength(3));
    ends[1]?.(returned('1'));
    ends[2]?.(returned('2'));
    expect(await second).toMatchObject({ outcome: 'success', text: '1' });
    expect(await afterFree).toMatchObject({ outcome: 'success', text: '2' });
  });

  it('a run the executor has no slot for', async () => {
    const run = scriptRun(SCRIPT, () => failed('busy', null, null));

    expect(await run.call(INPUT)).toEqual({
      ...REFUSED,
      text: 'the code executor is busy',
    });
  });
});

// Catches: a tool the owner has no right to found by its exact name, and a search that spends one of the run's calls or
// leaves an audit row.
it('a script finds only the tools its owner has now, and a search is not a call', async () => {
  const answers: unknown[] = [];
  const run = scriptRun({ ...SCRIPT, outputFields: null }, async (request) => {
    const { signal } = new AbortController();
    const search = (query: string) =>
      request.onRequest({ op: 'search', id: 1, query }, signal);
    answers.push(
      await search('mcp__backoffice__search_orders_secret'),
      await search(ALLOWED_TOOL.name),
    );
    expect(run.calls).toEqual([]);
    await request.onRequest(
      { op: 'call', id: 2, name: ALLOWED_TOOL.name, args: {} },
      signal,
    );
    return returned('1');
  });

  await run.call(INPUT);

  expect(answers).toEqual([
    { kind: 'value', value: [] },
    {
      kind: 'value',
      value: [
        {
          name: 'mcp__logs__search',
          description: 'Search log lines',
          changes: false,
          args: { type: 'object' },
        },
      ],
    },
  ]);
  expect(run.calls).toEqual([1]);
});

// Catches: a script whose searches hold the event loop of the whole API process.
describe('the searches of a script are bounded', () => {
  it.each([
    [
      'a query over the length',
      1,
      'x'.repeat(501),
      {
        kind: 'error',
        error: {
          outcome: 'refused',
          reason: 'invalid_arguments',
          text: 'the query is longer than 500 characters',
        },
      },
    ],
    [
      'a search over the count',
      51,
      'logs',
      { kind: 'finish', reason: 'call_limit' },
    ],
  ])('%s', async (_, searches, query, expected) => {
    let last: unknown;
    const run = scriptRun(
      { ...SCRIPT, outputFields: null },
      async (request) => {
        for (let id = 1; id <= searches; id += 1)
          last = await request.onRequest(
            { op: 'search', id, query },
            new AbortController().signal,
          );
        return returned('1');
      },
    );

    await run.call(INPUT);

    expect(last).toEqual(expected);
  });
});

// Catches: a script started without a stored intent, which the next step would start a second time.
it('a read run whose intent is fenced starts no process', async () => {
  const run = scriptRun(SCRIPT, '{"count":1}', async () => ({
    outcome: 'fenced',
  }));

  await run.call(INPUT);

  expect(run.runs).toHaveLength(0);
});

// Catches: a changing script that failed halfway and whose text lets the agent repeat its calls blindly.
it.each([
  ['read', 'time limit exceeded (30 s)'],
  [
    'write',
    'time limit exceeded (30 s). Some calls of the script may have been carried out: check before repeating them.',
  ],
] as const)(
  'a failed %s run says whether its calls may have been carried out',
  async (runClass, text) => {
    const run = scriptRun({ ...SCRIPT, class: runClass }, () =>
      failed('timeout', null, null),
    );

    expect(await run.call(INPUT)).toMatchObject({
      outcome: 'tool_error',
      text,
    });
  },
);
