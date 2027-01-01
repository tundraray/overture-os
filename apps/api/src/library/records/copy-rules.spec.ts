import type { AgentContent, RecordBody } from '@overture-os/contracts';

import { planCopy, type CopyInput } from './copy-rules';

const ANYA_MODEL = 'anthropic/sonnet';
const PLATFORM_MODEL = 'anthropic/haiku';
const BORIS_FIRST = 'anthropic/alpha';
const AGENT_SEEN = '00000000-0000-4000-8000-000000000001';
const AGENT_HIDDEN = '00000000-0000-4000-8000-000000000002';

function agent(fields: Partial<AgentContent> = {}): RecordBody {
  return {
    kind: 'agent',
    content: {
      executor: 'model',
      prompt: 'Review the payments',
      servers: ['sentry'],
      model: ANYA_MODEL,
      maxTurns: 20,
      agents: [],
      tools: [],
      skills: [],
      ...fields,
    },
  };
}

const subagent = {
  name: 'Collector',
  description: 'Collects data',
  prompt: 'Collect',
  servers: ['sentry', 'jira'],
  model: PLATFORM_MODEL,
  maxTurns: 10,
  maxRuns: 1,
};

const deepAgent: RecordBody = {
  kind: 'deep_agent',
  content: {
    prompt: 'Gather the answer as a team',
    servers: [],
    model: ANYA_MODEL,
    maxTurns: 20,
    subagents: [subagent],
    finalSubagent: null,
    listDelegation: true,
    selfLearning: false,
    scripts: [],
    procedures: [],
    skills: [],
  },
};

function copy(fields: Partial<CopyInput>): CopyInput {
  return {
    name: 'payment review',
    body: agent(),
    takenNames: [],
    usableServers: ['sentry'],
    allowedModels: [ANYA_MODEL],
    defaultModel: PLATFORM_MODEL,
    visibleAgentIds: [AGENT_SEEN],
    attachableSkills: [],
    language: 'en',
    ...fields,
  };
}

describe("copy rule: a free name with the copy suffix, the copier's servers, each model replaced by the rule for an unavailable model, agents the copier does not see dropped and listed", () => {
  it.each<{ name: string; input: CopyInput; expected: unknown }>([
    {
      name: 'step 1: a model allowed to the copier stays',
      input: copy({}),
      expected: expect.objectContaining({ body: agent(), replacedModels: [] }),
    },
    {
      name: 'step 2: the platform model when allowed',
      input: copy({ allowedModels: [BORIS_FIRST, PLATFORM_MODEL] }),
      expected: expect.objectContaining({
        body: agent({ model: PLATFORM_MODEL }),
        replacedModels: [
          { subagent: null, from: ANYA_MODEL, to: PLATFORM_MODEL },
        ],
      }),
    },
    {
      name: 'a deep agent: each model replaced, servers the copier lacks dropped per subagent',
      input: copy({ body: deepAgent, allowedModels: [PLATFORM_MODEL] }),
      expected: expect.objectContaining({
        body: {
          kind: 'deep_agent',
          content: {
            ...deepAgent.content,
            model: PLATFORM_MODEL,
            subagents: [{ ...subagent, servers: ['sentry'] }],
          },
        },
        removedServers: [{ subagent: 'Collector', servers: ['jira'] }],
        replacedModels: [
          { subagent: null, from: ANYA_MODEL, to: PLATFORM_MODEL },
        ],
      }),
    },
    {
      name: 'all servers become the servers usable to the copier',
      input: copy({
        body: agent({ servers: ['*'] }),
        usableServers: ['sentry', 'gitlab'],
      }),
      expected: expect.objectContaining({
        body: agent({ servers: ['sentry', 'gitlab'] }),
        removedServers: [],
      }),
    },
    {
      name: 'agents the copier does not see are dropped and listed',
      input: copy({ body: agent({ agents: [AGENT_SEEN, AGENT_HIDDEN] }) }),
      expected: expect.objectContaining({
        body: agent({ agents: [AGENT_SEEN] }),
        removedAgents: [AGENT_HIDDEN],
      }),
    },
    {
      name: 'the least free number, case aside',
      input: copy({
        takenNames: ['Payment review — copy', 'payment review — copy 3'],
      }),
      expected: expect.objectContaining({ name: 'payment review — copy 2' }),
    },
  ])('$name', ({ input, expected }) => {
    expect(planCopy(input)).toEqual(expected);
  });
});
