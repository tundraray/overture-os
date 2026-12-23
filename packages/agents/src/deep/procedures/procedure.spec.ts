import {
  ProcedureDefinitionSchema,
  ScriptSchema,
} from '@overture-os/contracts';

import { procedureStoredResult } from '../../session/call-records';
import type { CallState } from '../../session/call-state';
import type { HistoryContent } from '../../session/history-entries';
import {
  nextProcedureAction,
  procedureTool,
  projectOperation,
} from './procedure';

const definition = ProcedureDefinitionSchema.parse({
  name: 'investigate',
  description: 'Investigate the logs',
  inputs: [{ name: 'customer', description: 'Customer', type: 'string' }],
  operations: [
    {
      id: 'collect',
      kind: 'script',
      script: 'collect',
      inputs: [
        { name: 'customer', from: { kind: 'input', field: 'customer' } },
      ],
    },
    {
      id: 'analyze',
      kind: 'task',
      subagent: 'Analyst',
      instruction: 'Explain the count',
      inputs: [
        {
          name: 'count',
          from: { kind: 'operation', operationId: 'collect', field: 'count' },
        },
      ],
      outputs: [{ name: 'cause', description: 'Cause', type: 'string' }],
    },
  ],
  completion: {
    outputs: [
      {
        name: 'cause',
        from: { kind: 'operation', operationId: 'analyze', field: 'cause' },
      },
    ],
    evidence: [{ operationId: 'collect', kind: 'operation_result' }],
  },
});

// The script operation's result fields come from the script's schema.
const scripts = [
  ScriptSchema.parse({
    name: 'collect',
    description: 'Collect the logs',
    inputFields: [
      { name: 'customer', description: 'Customer', type: 'string' },
    ],
    outputFields: [{ name: 'count', description: 'Count', type: 'number' }],
    code: 'return { count: 4 };',
    class: 'read',
    owner: null,
  }),
];

const parent = {
  callId: 'parent',
  args: { input: { customer: 'A' } },
  result: null,
};

function operation(
  id: string,
  result: HistoryContent<'tool_result'> | null = null,
): CallState {
  return {
    callId: id,
    origin: { kind: 'procedure', procedureCallId: 'parent', operationId: id },
    answerSeq: 2,
    position: 0,
    tool: id,
    server: null,
    args: {},
    state: result === null ? 'requested' : 'done',
    sentAt: null,
    delegation: null,
    result,
  };
}

function result(
  id: string,
  procedureValue: NonNullable<HistoryContent<'tool_result'>['procedureValue']>,
): HistoryContent<'tool_result'> {
  return {
    callId: id,
    tool: id,
    server: null,
    args: {},
    outcome: 'success',
    refusalReason: null,
    refusalDetail: null,
    text: 'preview only',
    startedAt: null,
    finishedAt: null,
    sources: [],
    file: null,
    procedureValue,
  };
}

describe('procedure sequence', () => {
  it('uses the strict typed tool schema', () => {
    const { argsSchema } = procedureTool(definition);
    expect(argsSchema.safeParse(parent.args).success).toBe(true);
    expect(argsSchema.safeParse({ input: { customer: 1 } }).success).toBe(
      false,
    );
    expect(
      argsSchema.safeParse({ input: { customer: 'A', extra: 1 } }).success,
    ).toBe(false);
  });

  it('binds only checked fields and resumes a committed call without opening it twice', () => {
    const next = (calls: CallState[]) =>
      nextProcedureAction(definition, parent, calls, 'coordinator');
    expect(next([])).toEqual({
      kind: 'open',
      operationId: 'collect',
      call: {
        tool: 'script__collect',
        server: null,
        args: { input: { customer: 'A' } },
      },
    });
    const pending = operation('collect');
    expect(next([pending])).toEqual({ kind: 'run', call: pending });

    const checked = projectOperation(definition.operations[0]!, scripts, {
      count: 4,
      extra: 'ignored',
    });
    expect(checked).toEqual({ kind: 'valid', fields: { count: 4 } });
    const collected = operation('collect', result('collect', checked));
    expect(next([collected])).toMatchObject({
      kind: 'open',
      operationId: 'analyze',
      call: {
        tool: 'task',
        args: {
          subagentType: 'Analyst',
          description: expect.stringContaining('{&quot;count&quot;:4}'),
        },
      },
    });
    const analyzed = operation(
      'analyze',
      result(
        'analyze',
        projectOperation(
          definition.operations[1]!,
          scripts,
          '{"cause":"timeout"}',
        ),
      ),
    );
    expect(next([collected, analyzed])).toEqual({
      kind: 'completed',
      values: { cause: 'timeout' },
      evidence: [{ agentId: 'coordinator', callId: 'collect' }],
      completed: [
        { operationId: 'collect', callId: 'collect' },
        { operationId: 'analyze', callId: 'analyze' },
      ],
    });
  });

  // Catches an interrupted script that reads as an ordinary failure, so the agent repeats what it already did.
  it('ends with the cause of an interrupted script and its warning', () => {
    const interrupted: HistoryContent<'tool_result'> = {
      ...result('collect', { kind: 'invalid', reason: 'not used' }),
      outcome: 'interrupted',
      interruption: 'restarted',
      procedureValue: undefined,
    };
    expect(
      nextProcedureAction(
        definition,
        parent,
        [operation('collect', interrupted)],
        'coordinator',
      ),
    ).toEqual({
      kind: 'incomplete',
      operationId: 'collect',
      reason:
        'the run was interrupted by a server restart. Some calls of the script may have been carried out: check before repeating them.',
      completed: [],
    });
  });

  it('stops at a wrong field and keeps earlier completed operations', () => {
    const bad = projectOperation(definition.operations[0]!, scripts, {
      count: '4',
    });
    expect(bad.kind).toBe('invalid');
    expect(
      nextProcedureAction(
        definition,
        parent,
        [operation('collect', result('collect', bad))],
        'coordinator',
      ),
    ).toMatchObject({
      kind: 'incomplete',
      operationId: 'collect',
      completed: [],
    });
    const collected = operation(
      'collect',
      result('collect', { kind: 'valid', fields: { count: 4 } }),
    );
    const failed = operation(
      'analyze',
      result('analyze', { kind: 'invalid', reason: 'missing cause' }),
    );
    expect(
      nextProcedureAction(
        definition,
        parent,
        [collected, failed],
        'coordinator',
      ),
    ).toMatchObject({
      kind: 'incomplete',
      operationId: 'analyze',
      completed: [{ operationId: 'collect', callId: 'collect' }],
    });
  });
});

// A partial result names call IDs; the ordinary reader must have the checked output.
describe('stored procedure results', () => {
  it('stores checked fields when the ordinary tool did not store a result', () => {
    expect(
      procedureStoredResult({ kind: 'valid', fields: { count: 4 } }, undefined),
    ).toEqual({ value: { count: 4 }, text: '{\n  "count": 4\n}' });
  });

  it('preserves an existing full result and never stores invalid fields', () => {
    const full = { value: { count: 4 }, text: 'original' };
    expect(
      procedureStoredResult({ kind: 'valid', fields: { count: 4 } }, full),
    ).toBe(full);
    expect(
      procedureStoredResult({ kind: 'invalid', reason: 'missing' }, null),
    ).toBeUndefined();
    expect(procedureStoredResult(undefined, undefined)).toBeUndefined();
  });
});
