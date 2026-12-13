import { ProcedureDefinitionSchema } from '@overture-os/contracts';

import type { CallState } from '../../session/call-state';
import type { HistoryContent } from '../../session/history-entries';
import { procedureView } from './procedure-view';

const definition = ProcedureDefinitionSchema.parse({
  name: 'investigate',
  description: 'Investigate the failure',
  inputs: [],
  operations: [
    {
      id: 'collect',
      kind: 'script',
      script: 'collect',
      inputs: [],
      outputs: [{ name: 'count', description: 'Count', type: 'number' }],
    },
    {
      id: 'analyze',
      kind: 'task',
      subagent: 'Analyst',
      instruction: 'Explain the count',
      inputs: [],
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

const parent: CallState = {
  callId: 'parent',
  origin: { kind: 'model' },
  answerSeq: 2,
  position: 0,
  tool: 'procedure__investigate',
  server: null,
  args: {},
  state: 'requested',
  sentAt: null,
  delegation: null,
  attempts: 0,
  result: null,
};

function result(callId: string): HistoryContent<'tool_result'> {
  return {
    callId,
    tool: 'script__collect',
    server: null,
    args: {},
    outcome: 'success',
    refusalReason: null,
    refusalDetail: null,
    text: 'preview',
    startedAt: null,
    finishedAt: null,
    sources: [],
    file: null,
  };
}

const collect: CallState = {
  ...parent,
  callId: 'collect-call',
  origin: {
    kind: 'procedure',
    procedureCallId: parent.callId,
    operationId: 'collect',
  },
  state: 'done',
  result: {
    ...result('collect-call'),
    procedureValue: { kind: 'valid', fields: { count: 1 } },
  },
};
const analyze: CallState = {
  ...parent,
  callId: 'analyze-call',
  origin: {
    kind: 'procedure',
    procedureCallId: parent.callId,
    operationId: 'analyze',
  },
  tool: 'task',
  state: 'sending',
  delegation: { taskIds: ['child'] },
};

// UX-01/03: the projection reflects checked output, not merely a sent call.
describe('procedure progress', () => {
  it('keeps pending, checked and awaited operations distinct', () => {
    expect(procedureView(definition, parent, [], false)).toMatchObject({
      status: 'pending',
      operations: [{ status: 'pending' }, { status: 'pending' }],
    });
    expect(
      procedureView(definition, parent, [collect, analyze], false),
    ).toMatchObject({
      status: 'running',
      operations: [
        { status: 'completed', callId: 'collect-call' },
        { status: 'running', callId: 'analyze-call', childTaskId: 'child' },
      ],
    });
  });

  it('does not show success when every operation ran but evidence failed', () => {
    const checked: CallState = {
      ...analyze,
      state: 'done',
      result: {
        ...result('analyze-call'),
        procedureValue: { kind: 'valid', fields: { cause: 'Timeout' } },
      },
    };
    const incomplete: CallState = {
      ...parent,
      state: 'done',
      result: {
        ...result(parent.callId),
        outcome: 'tool_error',
        text: '{"kind":"incomplete","reason":"required evidence is missing"}',
      },
    };
    expect(
      procedureView(definition, incomplete, [collect, checked], false),
    ).toMatchObject({
      status: 'incomplete',
      reason: 'required evidence is missing',
      operations: [{ status: 'completed' }, { status: 'completed' }],
    });
  });

  it('keeps the completed operation after a stop', () => {
    expect(
      procedureView(definition, parent, [collect, analyze], true),
    ).toMatchObject({
      status: 'stopped',
      operations: [{ status: 'completed' }, { status: 'stopped' }],
    });
  });

  it('shows a contract failure and leaves later operations not run', () => {
    const invalid: CallState = {
      ...collect,
      result: {
        ...result(collect.callId),
        procedureValue: { kind: 'invalid', reason: 'invalid count' },
      },
    };
    const incomplete: CallState = {
      ...parent,
      state: 'done',
      result: { ...result(parent.callId), outcome: 'tool_error' },
    };
    expect(
      procedureView(definition, incomplete, [invalid], false),
    ).toMatchObject({
      status: 'incomplete',
      operations: [
        { status: 'failed', reason: 'invalid count' },
        { status: 'not_run' },
      ],
    });
  });
});
