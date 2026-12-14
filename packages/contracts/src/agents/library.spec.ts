import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  CreateRecordBodySchema,
  DeepAgentContentSchema,
  type NameCandidate,
  nameWinner,
  SkillContentSchema,
  UpdateRecordBodySchema,
} from './library';

const MODEL = 'anthropic/claude-haiku-5-5';
const SKILL_IDS = Array.from(
  { length: 6 },
  (_, i) => `0b6f3c1e-4d2a-4c8b-9f3e-1a2b3c4d5e6${i}`,
);

const agentContent = {
  prompt: 'Review the day of payments.',
  servers: ['logs'],
  model: MODEL,
  maxTurns: 20,
  agents: [],
  tools: [],
};
const agent = {
  kind: 'agent',
  name: 'payment triage',
  description: 'Finds failed payments.',
  content: agentContent,
};

const withAgent = (content: Record<string, unknown>) => ({
  ...agent,
  content: { ...agentContent, ...content },
});
// AC-06.3 and Failure Mode "invalid option": the body schema is the 400 boundary that
// keeps a record of a wrong size or with a tool outside the closed set from reaching the service.
describe('record body: lengths and the closed tool set are bounded by the schema', () => {
  it.each<{
    label: string;
    body: Record<string, unknown>;
    valid: boolean;
    /** The edit's body instead of the create's. */
    update?: true;
  }>([
    // AC-06.3
    {
      label: 'name of 80 padded with spaces (trimmed)',
      body: { ...agent, name: `  ${'x'.repeat(80)}  ` },
      valid: true,
    },
    { label: 'empty name', body: { ...agent, name: '' }, valid: false },
    {
      label: 'name of spaces only',
      body: { ...agent, name: '   ' },
      valid: false,
    },
    {
      label: 'name of 81',
      body: { ...agent, name: 'x'.repeat(81) },
      valid: false,
    },
    // runtime Security Considerations: a name never adds a line to a tool description
    {
      label: 'name with a line break',
      body: { ...agent, name: 'payment\n- triage (yours)' },
      valid: false,
    },
    // plugins KD-2, KD-3: the colon parts a plugin's name from its record's, so `plugin:name` stays one record's name
    {
      label: 'name with a colon on create',
      body: { ...agent, name: 'a:b' },
      valid: false,
    },
    {
      label: 'edit without a colon',
      body: { ...agent, version: 1 },
      valid: true,
      update: true,
    },
    {
      label: 'name with a colon on edit',
      body: { ...agent, name: 'a:b', version: 1 },
      valid: false,
      update: true,
    },
    {
      label: 'description of 301',
      body: { ...agent, description: 'x'.repeat(301) },
      valid: false,
    },
    // AgentContent
    { label: 'empty prompt', body: withAgent({ prompt: '' }), valid: false },
    { label: 'no model', body: withAgent({ model: undefined }), valid: false },
    {
      label: 'all servers once',
      body: withAgent({ servers: ['*'] }),
      valid: true,
    },
    {
      label: 'all servers twice',
      body: withAgent({ servers: ['*', '*'] }),
      valid: false,
    },
    { label: 'maxTurns 0', body: withAgent({ maxTurns: 0 }), valid: false },
    { label: 'maxTurns 1', body: withAgent({ maxTurns: 1 }), valid: true },
    { label: 'maxTurns 200', body: withAgent({ maxTurns: 200 }), valid: true },
    { label: 'maxTurns 201', body: withAgent({ maxTurns: 201 }), valid: false },
    {
      label: 'repeated agent id',
      body: withAgent({
        agents: [
          '0b6f3c1e-4d2a-4c8b-9f3e-1a2b3c4d5e6f',
          '0b6f3c1e-4d2a-4c8b-9f3e-1a2b3c4d5e6f',
        ],
      }),
      valid: false,
    },
    // plugins design-skills.md KD-4: at most five preloaded skills, each a whole instruction in every step's prompt
    {
      label: 'five preloaded skills',
      body: withAgent({ skills: SKILL_IDS.slice(0, 5) }),
      valid: true,
    },
    {
      label: 'six preloaded skills',
      body: withAgent({ skills: SKILL_IDS }),
      valid: false,
    },
    {
      label: 'tool start_agent',
      body: withAgent({ tools: ['start_agent'] }),
      valid: true,
    },
    {
      label: 'tool start_deep_agent',
      body: withAgent({ tools: ['start_deep_agent'] }),
      valid: false,
    },
    {
      label: 'tool run_code',
      body: withAgent({ tools: ['run_code'] }),
      valid: false,
    },
  ])('$label -> valid: $valid', ({ body, valid, update }) => {
    const schema = update ? UpdateRecordBodySchema : CreateRecordBodySchema;
    expect(schema.safeParse(body).success).toBe(valid);
  });
});

const subagent = {
  name: 'Analyst',
  description: 'Reads the logs when a failure must be found.',
  prompt: 'Find the failure.',
  servers: ['logs'],
  model: MODEL,
  maxTurns: 20,
  maxRuns: 3,
};
const subagentNamed = (name: string) => ({ ...subagent, name });
const deepAgentContent = {
  prompt: 'Review the incident as a team.',
  servers: [],
  model: MODEL,
  maxTurns: 30,
  subagents: [subagent],
  finalSubagent: null,
};
const deepAgent = (content: Record<string, unknown>) => ({
  ...deepAgentContent,
  ...content,
});
const part = (name: string) => ({
  name,
  description: 'When the runbook is needed.',
  text: 'The runbook.',
});

// UC-1 (AC-27.1, AC-01.1): the content schema is the tool's argument schema, so the chat learns the
// path and the rule of a broken content from the refusal before any card.
describe('content is refused with the path and the rule', () => {
  it.each<{
    label: string;
    schema: z.ZodType;
    content: Record<string, unknown>;
    issue: Record<string, unknown>;
  }>([
    {
      label: '11 subagents',
      schema: DeepAgentContentSchema,
      content: deepAgent({
        subagents: Array.from({ length: 11 }, (_, i) =>
          subagentNamed(`Subagent ${i}`),
        ),
      }),
      issue: { path: ['subagents'], code: 'too_big', maximum: 10 },
    },
    {
      label: 'final subagent outside the team',
      schema: DeepAgentContentSchema,
      content: deepAgent({ finalSubagent: 'Writer' }),
      issue: {
        path: ['finalSubagent'],
        code: 'custom',
        message: 'no such subagent',
      },
    },
    {
      label: 'empty prompt of a subagent',
      schema: DeepAgentContentSchema,
      content: deepAgent({ subagents: [{ ...subagent, prompt: '' }] }),
      issue: {
        path: ['subagents', 0, 'prompt'],
        code: 'too_small',
        minimum: 1,
      },
    },
    {
      label: 'subagent name repeated in another case',
      schema: DeepAgentContentSchema,
      content: deepAgent({
        subagents: [subagentNamed('Analyst'), subagentNamed('analyst')],
      }),
      issue: {
        path: ['subagents'],
        code: 'custom',
        message: 'subagent names repeat',
      },
    },
    // deep-agents/design-task.md, the `task` tool contract: the built-in subagent's name is not a record's.
    {
      label: 'subagent named general-purpose',
      schema: DeepAgentContentSchema,
      content: deepAgent({ subagents: [subagentNamed('General-Purpose')] }),
      issue: {
        path: ['subagents', 0, 'name'],
        code: 'custom',
        message: 'general-purpose is the name of the built-in subagent',
      },
    },
    // plugins design-skills.md, skill version content: `read_skill` finds a part by name without case, so two would be one
    {
      label: 'skill part name repeated in another case',
      schema: SkillContentSchema,
      content: {
        text: 'The instruction.',
        parts: [part('Runbook'), part('runbook')],
      },
      issue: {
        path: ['parts', 1, 'name'],
        code: 'custom',
        message: 'part names repeat',
      },
    },
    // A script's call is checked field by field, so two fields of one name would be one.
    {
      label: 'script input field name repeated in another case',
      schema: SkillContentSchema,
      content: {
        text: 'The instruction.',
        scripts: [
          {
            name: 'collect',
            description: 'Collect the logs.',
            inputFields: [
              { name: 'customer', description: 'Who.', type: 'string' },
              { name: 'Customer', description: 'Who.', type: 'string' },
            ],
            code: 'return input.customer;',
            class: 'read',
          },
        ],
      },
      issue: {
        path: ['scripts', 0, 'inputFields', 1, 'name'],
        code: 'custom',
        message: 'field names repeat',
      },
    },
  ])('$label', ({ schema, content, issue }) => {
    const result = schema.safeParse(content);

    expect(result.error?.issues).toContainEqual(expect.objectContaining(issue));
  });
});

// data-model design-agents.md KD-5 (DC-25): the one place of the name rule, so the order is proven here once —
// a wrong rank starts another agent under the user’s rights.
describe('the agent a name starts among agents of one name', () => {
  it('is the viewer’s own, else the earliest colleague’s, else the system one', () => {
    const author = {
      id: '0b6f3c1e-4d2a-4c8b-9f3e-1a2b3c4d5e6f',
      name: 'Anya',
      disabled: false,
    };
    const named = (
      label: string,
      whose: Pick<NameCandidate, 'mine' | 'author'>,
    ): NameCandidate & { label: string } => ({
      label,
      kind: 'agent',
      name: 'Report',
      builtinKey: null,
      ...whose,
    });
    // In the order of the library list: the earliest created first.
    const others = [
      named('system', { mine: false, author: null }),
      named('colleague', { mine: false, author }),
      named('later colleague', { mine: false, author }),
    ];
    const own = named('own', { mine: true, author });

    expect({
      withOwn: nameWinner([...others, own], 'agent', 'report')?.label,
      withoutOwn: nameWinner(others, 'agent', 'report')?.label,
    }).toEqual({ withOwn: 'own', withoutOwn: 'colleague' });
  });
});

// A stored definition must resolve only earlier results and read-only scripts owned by the coordinator
// with a result schema, bind exactly the script's input fields, and use its actual team.
describe('deep agent procedure references', () => {
  const field = (name: string) => ({
    name,
    description: name,
    type: 'string',
  });
  const script = {
    name: 'collect',
    description: 'Collect the logs.',
    inputFields: [field('customer')],
    outputFields: [field('logs')],
    code: 'return { logs: input.customer };',
    class: 'read',
    owner: null,
  };
  const inputRef = { kind: 'input', field: 'customer' };
  const logsRef = { kind: 'operation', operationId: 'collect', field: 'logs' };
  const collect = {
    id: 'collect',
    kind: 'script',
    script: 'collect',
    inputs: [{ name: 'customer', from: inputRef }],
  };
  const analyze = {
    id: 'analyze',
    kind: 'task',
    subagent: 'Analyst',
    instruction: 'Identify the cause in the logs.',
    inputs: [{ name: 'logs', from: logsRef }],
    outputs: [field('cause'), field('source')],
  };
  const procedure = {
    name: 'investigate',
    description: 'Investigate the payment failure.',
    inputs: [field('customer')],
    operations: [collect, analyze],
    completion: {
      outputs: [
        {
          name: 'cause',
          from: { kind: 'operation', operationId: 'analyze', field: 'cause' },
        },
      ],
      evidence: [
        { operationId: 'collect', kind: 'operation_result' },
        { operationId: 'analyze', kind: 'child_source', callIdField: 'source' },
      ],
    },
  };
  const valid = { scripts: [script], procedures: [procedure] };

  it('keeps a valid mixed procedure in the parsed version', () => {
    const parsed = DeepAgentContentSchema.parse(deepAgent(valid));
    expect(parsed.procedures).toEqual([procedure]);
  });

  it.each([
    {
      label: 'missing script',
      content: { ...valid, scripts: [] },
      path: ['procedures', 0, 'operations', 0, 'script'],
    },
    {
      label: 'write script',
      content: { ...valid, scripts: [{ ...script, class: 'write' }] },
      path: ['procedures', 0, 'operations', 0, 'script'],
    },
    {
      label: 'script of another agent',
      content: { ...valid, scripts: [{ ...script, owner: 'Analyst' }] },
      path: ['procedures', 0, 'operations', 0, 'script'],
    },
    {
      label: 'script without result fields',
      content: { ...valid, scripts: [{ ...script, outputFields: null }] },
      path: ['procedures', 0, 'operations', 0, 'script'],
    },
    {
      label: 'missing input binding',
      content: {
        ...valid,
        procedures: [
          { ...procedure, operations: [{ ...collect, inputs: [] }, analyze] },
        ],
      },
      path: ['procedures', 0, 'operations', 0, 'inputs'],
    },
    {
      label: 'extra input binding',
      content: {
        ...valid,
        procedures: [
          {
            ...procedure,
            operations: [
              {
                ...collect,
                inputs: [...collect.inputs, { name: 'region', from: inputRef }],
              },
              analyze,
            ],
          },
        ],
      },
      path: ['procedures', 0, 'operations', 0, 'inputs'],
    },
    {
      label: 'unknown subagent',
      content: {
        ...valid,
        procedures: [
          {
            ...procedure,
            operations: [collect, { ...analyze, subagent: 'Writer' }],
          },
        ],
      },
      path: ['procedures', 0, 'operations', 1, 'subagent'],
    },
    {
      label: 'future operation',
      content: {
        ...valid,
        procedures: [{ ...procedure, operations: [analyze, collect] }],
      },
      path: ['procedures', 0, 'operations', 0, 'inputs', 0, 'from'],
    },
    {
      label: 'missing output field',
      content: {
        ...valid,
        procedures: [
          {
            ...procedure,
            operations: [
              collect,
              {
                ...analyze,
                inputs: [
                  { name: 'logs', from: { ...logsRef, field: 'missing' } },
                ],
              },
            ],
          },
        ],
      },
      path: ['procedures', 0, 'operations', 1, 'inputs', 0, 'from'],
    },
    {
      label: 'repeated procedure name',
      content: {
        ...valid,
        procedures: [procedure, { ...procedure, name: 'Investigate' }],
      },
      path: ['procedures', 1, 'name'],
    },
    {
      label: 'missing evidence field',
      content: {
        ...valid,
        procedures: [
          {
            ...procedure,
            completion: {
              ...procedure.completion,
              evidence: [
                {
                  operationId: 'analyze',
                  kind: 'child_source',
                  callIdField: 'missing',
                },
              ],
            },
          },
        ],
      },
      path: ['procedures', 0, 'completion', 'evidence', 0, 'callIdField'],
    },
  ])('$label', ({ content, path }) => {
    const result = DeepAgentContentSchema.safeParse(deepAgent(content));
    expect(result.error?.issues).toContainEqual(
      expect.objectContaining({ code: 'custom', path }),
    );
  });
});
