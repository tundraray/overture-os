import type {
  CodeRunner,
  FailReason,
  RunOutcome,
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
import type { OutsideAgentTool, ToolCaller } from '../tool';
import type { ToolRegistry } from '../tool-registry';
import type { ToolRunner } from '../tool-runner';
import {
  confirmedNamesOf,
  outcomeOfRun,
  RunCodeTool,
  runTexts,
} from './run-code';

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
    ],
    ['undefined as empty', returned(null), 'empty', '', 'printed'],
    ['an empty string as empty', returned('""'), 'empty', '', 'printed'],
    ['an empty array as empty', returned('[]'), 'empty', '[]', 'printed'],
    ['a number as its JSON', returned('42'), 'success', '42', 'printed'],
    [
      'an object as its JSON',
      returned('{"api":3}'),
      'success',
      '{"api":3}',
      'printed',
    ],
    [
      'a result that is not JSON as a broken protocol',
      returned('{oops'),
      'tool_error',
      'the executor broke the protocol',
      null,
    ],
    [
      'a syntax error with its message and line',
      failed('syntax', 'SyntaxError: unexpected token', 3),
      'tool_error',
      'syntax error: SyntaxError: unexpected token; line 3',
      null,
    ],
    [
      'an exception with its message and line',
      failed('exception', 'TypeError: x is not a function', 5),
      'tool_error',
      'exception: TypeError: x is not a function; line 5',
      null,
    ],
    [
      'a timeout',
      failed('timeout', null, null),
      'tool_error',
      'time limit exceeded (30 s)',
      null,
    ],
    [
      'a memory limit with a line',
      failed('memory', null, 7),
      'tool_error',
      'memory limit exceeded (512 MB); line 7',
      null,
    ],
  ] as const)('gives %s', (_case, outcome, expectedOutcome, text, output) => {
    expect(outcomeOfRun(outcome, TEXTS)).toEqual({
      kind: 'done',
      outcome: expectedOutcome,
      text,
      output,
    });
  });
});

// DC-16, KD-10: a confirmed write run calls only the tools of the decided request's list.
describe('a confirmed write run takes its tool names only from the decided request', () => {
  it.each([
    [
      'the names of a list by the schema',
      {
        canCall: [
          { name: 'mcp__backoffice__create_incident_note', changes: true },
          { name: 'mcp__logs__search_logs', changes: false },
        ],
      },
      {
        ok: true,
        names: [
          'mcp__backoffice__create_incident_note',
          'mcp__logs__search_logs',
        ],
      },
    ],
    ['no names from an empty list', { canCall: [] }, { ok: true, names: [] }],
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
    expect(confirmedNamesOf(confirmed)).toEqual(expected);
  });
});

/** A script tool over a code runner that returns `value` and counts its runs. */
function scriptRun(script: SkillScript, value: string | null) {
  const runs: unknown[] = [];
  const codeRunner: CodeRunner = {
    run: async (request) => {
      runs.push(request.input);
      return { status: 'returned', value, output: '' };
    },
  };
  const tool = new RunCodeTool(
    codeRunner,
    { startAttempt: async () => 1 } as unknown as CallRecords,
    {} as CodeCallsRepository,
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
    { declaredMcpTools: async () => [] } as unknown as ToolRegistry,
    {} as ToolRunner,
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
  );
  const scriptTool = tool.scriptTool(
    script,
    'script__collect',
  ) as OutsideAgentTool<{ input?: unknown }>;
  return {
    runs,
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
        guard: async (work) => ({ outcome: 'committed', value: await work() }),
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

  expect(confirmation?.content({ input: INPUT }, [])).toEqual({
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
