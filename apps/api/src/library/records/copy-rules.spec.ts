import type { AgentContent, RecordBody } from '@overture-os/contracts';

import { TEXTS } from '../../i18n/texts';

import { planCopy, type CopyInput } from './copy-rules';

const ANYA_MODEL = 'anthropic/sonnet';
const PLATFORM_MODEL = 'anthropic/haiku';
const BORIS_FIRST = 'anthropic/alpha';
const BORIS_SECOND = 'anthropic/beta';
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

const LONG_NAME = 'a'.repeat(80);

// Flow 3: AC-05.4, AC-05.5, DC-5, DC-6, DC-7; Failure Mode «missing config» (no allowed model).
describe("copy rule: a free name with the copy suffix, the copier's servers, each model replaced by the four steps of Flow 3, agents the copier does not see dropped and listed", () => {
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
      name: 'AC-05.4: the first allowed model in "My access" order',
      input: copy({ allowedModels: [BORIS_FIRST, BORIS_SECOND] }),
      expected: expect.objectContaining({
        body: agent({ model: BORIS_FIRST }),
        replacedModels: [{ subagent: null, from: ANYA_MODEL, to: BORIS_FIRST }],
      }),
    },
    {
      name: 'AC-05.5: without allowed models the model stays',
      input: copy({ allowedModels: [] }),
      expected: expect.objectContaining({ body: agent(), replacedModels: [] }),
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
      name: 'DC-6: all servers become the servers usable to the copier',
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
      name: 'DC-7: agents the copier does not see are dropped and listed',
      input: copy({ body: agent({ agents: [AGENT_SEEN, AGENT_HIDDEN] }) }),
      expected: expect.objectContaining({
        body: agent({ agents: [AGENT_SEEN] }),
        removedAgents: [AGENT_HIDDEN],
      }),
    },
    {
      name: 'DC-5: the copy suffix',
      input: copy({}),
      expected: expect.objectContaining({ name: 'payment review — copy' }),
    },
    {
      name: 'DC-5: the least free number, case aside',
      input: copy({
        takenNames: ['Payment review — copy', 'payment review — copy 3'],
      }),
      expected: expect.objectContaining({ name: 'payment review — copy 2' }),
    },
    {
      name: 'DC-5: a long name is cut so the suffix fits in 80',
      input: copy({ name: LONG_NAME }),
      expected: expect.objectContaining({ name: `${'a'.repeat(73)} — copy` }),
    },
    {
      name: 'DC-5: a long name with a number is cut to 80',
      input: copy({
        name: LONG_NAME,
        takenNames: [`${'a'.repeat(73)} — copy`],
      }),
      expected: expect.objectContaining({
        name: `${'a'.repeat(71)} — copy 2`,
      }),
    },
    // i18n UC-3: AC-07.1 (MC-8).
    {
      name: 'own record ru: the copy mark in the copier’s language',
      input: copy({ language: 'ru' }),
      expected: expect.objectContaining({
        name: `payment review${TEXTS.ru.recordCopy.suffix}`,
      }),
    },
  ])('$name', ({ input, expected }) => {
    expect(planCopy(input)).toEqual(expected);
  });
});
