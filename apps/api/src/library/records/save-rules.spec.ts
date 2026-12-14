import type {
  AgentContent,
  RecordBody,
  RecordPin,
} from '@overture-os/contracts';
import type { SaveBody } from '../library.types';
import { pinnedContent } from './record-content';
import {
  decideDelete,
  decideSave,
  type SaveChoices,
  type SaveDecision,
  type SaveInput,
} from './save-rules';

const HAIKU = 'anthropic/haiku';
const SONNET = 'anthropic/sonnet';
const AGENT_SEEN = '00000000-0000-4000-8000-000000000001';
const AGENT_HIDDEN = '00000000-0000-4000-8000-000000000002';
const SKILL_SEEN = '00000000-0000-4000-8000-000000000011';
const SKILL_HIDDEN = '00000000-0000-4000-8000-000000000012';
const V1 = '00000000-0000-4000-8000-000000000101';
const V2 = '00000000-0000-4000-8000-000000000102';
const V3 = '00000000-0000-4000-8000-000000000103';

/** A body without skills: the rule takes it both as the one sent and as the stored one before the save. */
type Body = SaveBody & RecordBody;

type AgentFields = Omit<AgentContent, 'skills'>;

function agentFields(fields: Partial<AgentFields> = {}): AgentFields {
  return {
    prompt: 'Review the payments',
    servers: ['sentry'],
    model: HAIKU,
    maxTurns: 20,
    agents: [],
    tools: [],
    ...fields,
  };
}

function agent(fields: Partial<AgentFields> = {}): Body {
  return {
    name: 'payment review',
    description: 'Reviews the payments',
    kind: 'agent',
    content: { ...agentFields(fields), skills: [] },
  };
}

/** A deep agent whose subagents hold `subagentServers`, each with `subagentModel`. */
function deepAgent(
  subagentServers: string[][],
  subagentModel: string,
  selfLearning = false,
): Body {
  return {
    name: 'payment review',
    description: 'Gathers the answer',
    kind: 'deep_agent',
    content: {
      prompt: 'Gather the answer as a team',
      servers: [],
      model: HAIKU,
      maxTurns: 20,
      subagents: subagentServers.map((servers, index) => ({
        name: `Collector ${index + 1}`,
        description: 'Collects data',
        prompt: 'Collect',
        servers,
        model: subagentModel,
        maxTurns: 10,
        maxRuns: 1,
      })),
      finalSubagent: null,
      listDelegation: true,
      selfLearning,
      scripts: [],
      procedures: [],
      skills: [],
    },
  };
}

const user: SaveChoices = {
  scope: 'user',
  usableServers: ['sentry'],
  allowedModels: [HAIKU],
  visibleAgentIds: [AGENT_SEEN],
  attachableSkills: [{ recordId: SKILL_SEEN, versionId: V2 }],
};
const admin: SaveChoices = {
  scope: 'system',
  registryServers: ['sentry', 'gmail', 'jira'],
  catalogueModels: [HAIKU, SONNET],
  visibleAgentIds: [AGENT_SEEN],
  attachableSkills: [],
};

/** An agent's body choosing these skills by record id. */
function withSkills(skills: string[]): SaveBody {
  return {
    name: 'payment review',
    description: 'Reviews the payments',
    kind: 'agent',
    content: { ...agentFields(), skills },
  };
}

/** An agent as stored, pinning these pairs. */
function pinning(skills: RecordPin[]): RecordBody {
  return { kind: 'agent', content: { ...agentFields(), skills } };
}

function save(fields: Partial<SaveInput>): SaveInput {
  return {
    name: 'payment review',
    body: agent(),
    previous: null,
    takenNames: { own: [], system: [] },
    choices: user,
    toolLessModels: [],
    ...fields,
  };
}

const allowed: SaveDecision = { kind: 'allowed' };
const refused = (reason: string, path: string, values: string[]) => ({
  kind: 'refused',
  reason,
  path,
  values,
});
const nameTaken = (reason: string, name: string) => ({
  kind: 'name_taken',
  reason,
  path: 'name',
  values: [name],
});

// KD-4, Flow 1: AC-06.1, AC-06.2, AC-07.1, AC-07.2, AC-07.3, DC-8, DC-9, DC-10; deep-agents KD-4, UC-2: AC-06.4 (the path and the values).
describe('save rule: names unique per owner and against system records, only added servers and agents checked, the model checked when the user has one allowed, a refusal names the path and the values', () => {
  it.each<{ name: string; input: SaveInput; expected: unknown }>([
    {
      name: 'AC-06.1: the author has the name in another case and of another kind',
      input: save({
        name: 'Payment Review',
        takenNames: { own: ['payment review'], system: [] },
      }),
      expected: nameTaken('own', 'Payment Review'),
    },
    {
      name: 'AC-06.2: a new record takes the name of a system record',
      input: save({
        name: 'General-Purpose',
        takenNames: { own: [], system: ['general-purpose'] },
      }),
      expected: nameTaken('system', 'General-Purpose'),
    },
    {
      name: 'DC-8: a save that keeps the name is not checked against system records',
      input: save({
        name: 'general-purpose',
        previous: { name: 'General-purpose', body: agent(), builtinKey: null },
        takenNames: { own: [], system: ['general-purpose'] },
      }),
      expected: allowed,
    },
    {
      name: 'DC-8: a rename to a system record name is refused',
      input: save({
        name: 'general-purpose',
        previous: { name: 'my agent', body: agent(), builtinKey: null },
        takenNames: { own: [], system: ['general-purpose'] },
      }),
      expected: nameTaken('system', 'general-purpose'),
    },
    {
      // data-model design-agents.md: a record named `fork` could never be started by name.
      name: 'a user record takes the name of the fork in any case',
      input: save({ name: 'Fork' }),
      expected: nameTaken('system', 'Fork'),
    },
    {
      name: 'a system record takes the name of the fork',
      input: save({ name: 'fork', choices: admin }),
      expected: nameTaken('own', 'fork'),
    },
    {
      name: 'AC-07.1: an added server the author may not use',
      input: save({ body: agent({ servers: ['sentry', 'gmail'] }) }),
      expected: refused('server_not_allowed', 'servers', ['gmail']),
    },
    {
      name: 'AC-06.4: a subagent server the author may not use is named by its path',
      input: save({ body: deepAgent([['sentry'], ['sentry', 'jira']], HAIKU) }),
      expected: refused('server_not_allowed', 'subagents.1.servers', ['jira']),
    },
    {
      name: 'AC-07.2: a server the author lost stays on a prompt edit',
      input: save({
        body: agent({ servers: ['sentry', 'jira'], prompt: 'New prompt' }),
        previous: {
          name: 'payment review',
          body: agent({ servers: ['sentry', 'jira'] }),
          builtinKey: null,
        },
      }),
      expected: allowed,
    },
    {
      name: 'DC-10: all servers in a user record',
      input: save({ body: agent({ servers: ['*'] }) }),
      expected: refused('all_servers_not_allowed', 'servers', ['*']),
    },
    {
      name: 'AC-06.4: all servers in a subagent of a user record',
      input: save({ body: deepAgent([['sentry'], ['*']], HAIKU) }),
      expected: refused('all_servers_not_allowed', 'subagents.1.servers', [
        '*',
      ]),
    },
    {
      name: 'DC-9: a model not allowed while another one is',
      input: save({ body: agent({ model: SONNET }) }),
      expected: refused('model_not_allowed', 'model', [SONNET]),
    },
    {
      name: 'DC-9: a subagent model not allowed is named by its path',
      input: save({ body: deepAgent([['sentry']], SONNET) }),
      expected: refused('model_not_allowed', 'subagents.0.model', [SONNET]),
    },
    {
      name: 'DC-9: without allowed models the model is not checked',
      input: save({
        body: agent({ model: SONNET }),
        choices: { ...user, allowedModels: [] },
      }),
      expected: allowed,
    },
    {
      name: 'model-catalogue AC-06.1: a new model without tool calling is refused by its path',
      input: save({
        body: deepAgent([['sentry']], SONNET),
        choices: admin,
        toolLessModels: [SONNET],
      }),
      expected: refused('tools_not_supported', 'subagents.0.model', [SONNET]),
    },
    {
      name: 'model-catalogue AC-06.2: a model without tool calling already in the record stays',
      input: save({
        body: agent({ model: HAIKU, prompt: 'New prompt' }),
        previous: { name: 'payment review', body: agent(), builtinKey: null },
        toolLessModels: [HAIKU],
      }),
      expected: allowed,
    },
    {
      name: 'an added agent the author does not see',
      input: save({ body: agent({ agents: [AGENT_SEEN, AGENT_HIDDEN] }) }),
      expected: refused('agent_not_visible', 'agents', [AGENT_HIDDEN]),
    },
    {
      name: 'an added skill the author may not attach',
      input: save({ body: withSkills([SKILL_SEEN, SKILL_HIDDEN]) }),
      expected: refused('skill_not_visible', 'skills', [SKILL_HIDDEN]),
    },
    {
      name: 'a skill kept from before is not checked',
      input: save({
        body: withSkills([SKILL_HIDDEN]),
        previous: {
          name: 'payment review',
          body: pinning([{ recordId: SKILL_HIDDEN, versionId: V1 }]),
          builtinKey: null,
        },
      }),
      expected: allowed,
    },
    {
      name: 'an agent kept from before is not checked',
      input: save({
        body: agent({ agents: [AGENT_HIDDEN] }),
        previous: {
          name: 'payment review',
          body: agent({ agents: [AGENT_HIDDEN] }),
          builtinKey: null,
        },
      }),
      expected: allowed,
    },
    {
      name: 'AC-07.3: an admin takes any registry server, all servers and any catalogue model',
      input: save({
        body: deepAgent([['gmail', 'jira'], ['*']], SONNET),
        choices: admin,
        previous: { name: 'payment review', body: agent(), builtinKey: null },
      }),
      expected: allowed,
    },
    {
      name: 'self-learning AC-01.3: a default deep agent never learns, even by an admin',
      input: save({
        name: 'Deep agent',
        body: deepAgent([['sentry']], HAIKU, true),
        choices: admin,
        previous: {
          name: 'Deep agent',
          body: deepAgent([['sentry']], HAIKU),
          builtinKey: 'deep_agent',
        },
      }),
      expected: refused('builtin', 'selfLearning', []),
    },
    {
      name: 'AC-07.3: an admin takes all servers on a system record',
      input: save({ body: agent({ servers: ['*'] }), choices: admin }),
      expected: allowed,
    },
    {
      name: 'an admin may not add a server outside the registry',
      input: save({ body: agent({ servers: ['ghost'] }), choices: admin }),
      expected: refused('server_not_allowed', 'servers', ['ghost']),
    },
    {
      name: 'an admin may not add a model outside the catalogue',
      input: save({
        body: agent({ model: 'anthropic/ghost' }),
        choices: admin,
      }),
      expected: refused('model_not_allowed', 'model', ['anthropic/ghost']),
    },
    {
      name: 'a system record takes the name of another system record: reason own (the admin owns the system records)',
      input: save({
        name: 'Researcher',
        choices: admin,
        takenNames: { own: [], system: ['researcher'] },
      }),
      expected: nameTaken('own', 'Researcher'),
    },
  ])('$name', ({ input, expected }) => {
    expect(decideSave(input)).toEqual(expected);
  });
});

// AC-12.2; data-model design-agents.md KD-4, DC-22: no default agent can be deleted - one branch, any key.
describe('delete rule: a default agent is never deleted, any other agent is', () => {
  it.each<{ builtinKey: string | null; expected: unknown }>([
    { builtinKey: 'chat', expected: { kind: 'refused', reason: 'builtin' } },
    { builtinKey: null, expected: { kind: 'allowed' } },
  ])('key $builtinKey', ({ builtinKey, expected }) => {
    expect(decideDelete({ builtinKey })).toEqual(expected);
  });
});

// Every save by a person pins each chosen skill to the version its author may attach it in now; a skill he no longer
// sees keeps its pair from the previous version. The copy and the chat save take the same path.
// Catches: a save that takes a version from elsewhere than the attach rule (a kept, still visible skill left on its
// old version, a plugin's record pinned to a row of the lead's list), or that loses the previous pair of a skill the
// author lost.
describe('save pins: the attachable version for each chosen skill, the previous pair for one the author no longer sees', () => {
  it.each<{
    name: string;
    skills: string[];
    attachable: RecordPin[];
    previous: RecordPin[] | null;
    expected: RecordPin[];
  }>([
    {
      name: 'an added skill: the version the rule gives',
      skills: [SKILL_SEEN],
      attachable: [{ recordId: SKILL_SEEN, versionId: V2 }],
      previous: null,
      expected: [{ recordId: SKILL_SEEN, versionId: V2 }],
    },
    {
      name: 'a kept skill still attachable moves to the version the rule gives, in the order of the body',
      skills: [SKILL_HIDDEN, SKILL_SEEN],
      attachable: [{ recordId: SKILL_SEEN, versionId: V2 }],
      previous: [
        { recordId: SKILL_SEEN, versionId: V1 },
        { recordId: SKILL_HIDDEN, versionId: V3 },
      ],
      expected: [
        { recordId: SKILL_HIDDEN, versionId: V3 },
        { recordId: SKILL_SEEN, versionId: V2 },
      ],
    },
    {
      name: "a plugin's record: the active version the rule gives for the plugin's skill",
      skills: [SKILL_SEEN],
      attachable: [{ recordId: SKILL_SEEN, versionId: V3 }],
      previous: [{ recordId: SKILL_SEEN, versionId: V1 }],
      expected: [{ recordId: SKILL_SEEN, versionId: V3 }],
    },
    {
      name: 'a skill dropped from the body leaves the version',
      skills: [],
      attachable: [{ recordId: SKILL_SEEN, versionId: V2 }],
      previous: [{ recordId: SKILL_SEEN, versionId: V1 }],
      expected: [],
    },
  ])('$name', ({ skills, attachable, previous, expected }) => {
    const content = pinnedContent(
      withSkills(skills),
      attachable,
      previous === null ? null : pinning(previous),
    );
    expect(content).toEqual(expect.objectContaining({ skills: expected }));
  });
});
