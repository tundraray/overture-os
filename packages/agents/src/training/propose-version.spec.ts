import { createLogger } from '@overture-os/common';
import {
  type DeepAgentContent,
  DeepAgentContentSchema,
  ProcedureDefinitionSchema,
} from '@overture-os/contracts';
import type { StepEffects } from '@overture-os/runtime';
import { vi } from 'vitest';

import type { ToolCaller } from '../tools/tool';
import { createProposeVersionTool } from './propose-version';

const procedure = ProcedureDefinitionSchema.parse({
  name: 'investigate',
  description: 'Investigate the failure',
  inputs: [],
  operations: [
    {
      id: 'analyze',
      kind: 'task',
      subagent: 'Analyst',
      instruction: 'Find the failure',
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
    evidence: [{ operationId: 'analyze', kind: 'operation_result' }],
  },
});

const base = DeepAgentContentSchema.parse({
  prompt: 'Investigate failures',
  servers: [],
  model: null,
  maxTurns: 20,
  subagents: [
    {
      name: 'Analyst',
      description: 'Analyze failures',
      prompt: 'Find the cause',
      servers: [],
      model: null,
      maxTurns: 20,
      maxRuns: 3,
    },
  ],
  finalSubagent: null,
  procedures: [procedure],
});

function proposalTool() {
  const createVersion = vi.fn(
    async (_input: { content: DeepAgentContent }) => ({
      outcome: 'created',
      id: 'proposal',
      number: 2,
    }),
  );
  const setProposedVersion = vi.fn(async () => true);
  const tool = createProposeVersionTool({
    trainingRows: {
      find: async () => ({
        id: 'training',
        agentId: 'agent',
        baseVersionId: 'base',
        description: null,
        proposedVersionId: null,
      }),
      setProposedVersion,
    },
    agentRows: {
      findVersion: async () => ({
        kind: 'deep_agent',
        number: 1,
        content: base,
      }),
      createVersion,
    },
    logger: createLogger({ sinks: [], minLevel: 'error' }),
  } as unknown as Parameters<typeof createProposeVersionTool>[0]);
  const propose = (change: Record<string, unknown>) =>
    tool.execute({
      args: tool.argsSchema.parse({ changes: 'Improve the work', ...change }),
      callId: 'call',
      caller: { agentId: 'training', ownerId: 'owner' } as ToolCaller,
      effects: {} as StepEffects,
    });
  return { propose, createVersion, setProposedVersion };
}

// AC-05: omitting procedures keeps the base list; specifying it replaces
// the list. The proposal's complete definition must still resolve references.
describe('procedure proposals', () => {
  const revised = { ...procedure, description: 'Investigate payment failures' };

  it.each([
    ['omitted', { prompt: 'Review errors' }, [procedure]],
    ['replaced', { procedures: [revised] }, [revised]],
    ['removed', { procedures: [] }, []],
  ] as const)(
    'keeps the intended list when %s',
    async (_, change, expected) => {
      const { propose, createVersion, setProposedVersion } = proposalTool();
      expect(await propose(change)).toMatchObject({
        kind: 'done',
        outcome: 'success',
      });
      expect(createVersion).toHaveBeenCalledOnce();
      const saved = createVersion.mock.calls[0]?.[0].content;
      expect(saved?.procedures).toEqual(expected);
      expect(setProposedVersion).toHaveBeenCalledWith('training', 'proposal');
    },
  );

  it('refuses a proposal that leaves an invalid procedure reference', async () => {
    const { propose, createVersion, setProposedVersion } = proposalTool();
    const result = await propose({
      procedures: [
        {
          ...procedure,
          operations: [{ ...procedure.operations[0], subagent: 'Missing' }],
        },
      ],
    });
    expect(result).toMatchObject({
      kind: 'refused',
      reason: 'invalid_arguments',
    });
    expect(createVersion).not.toHaveBeenCalled();
    expect(setProposedVersion).not.toHaveBeenCalled();
  });
});
