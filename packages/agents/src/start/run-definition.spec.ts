import { NOTEPAD_TOOLS, type DeepAgentContent } from '@overture-os/contracts';

import { type RunStart } from '../session/run-start';

import { subagentStart } from './deep-definition';
import { runDefinition, type RunDefinition } from './run-definition';

/** a subagent has every notepad tool but the past documents. */
const SUBAGENT_NOTEPAD = NOTEPAD_TOOLS.filter(
  (tool) => tool !== 'notepad_past',
);

const HAIKU = 'anthropic/claude-haiku-5-5';
const SONNET = 'anthropic/claude-sonnet-5-5';
const DEEP_AGENT_ID = '00000000-0000-4000-8000-000000000004';

function subagent(
  name: string,
  maxRuns: number,
  description: string,
  model: string | null = HAIKU,
): DeepAgentContent['subagents'][number] {
  return {
    name,
    description,
    prompt: `You are ${name}.`,
    servers: name === 'gather' ? ['logs'] : [],
    model,
    maxTurns: 6,
    maxRuns,
  };
}

function deepAgent(finalSubagent: string): RunStart {
  return {
    version: {
      id: '00000000-0000-4000-8000-000000000009',
      agentId: DEEP_AGENT_ID,
      number: 3,
      personalOwnerId: null,
      kind: 'deep_agent',
      content: {
        prompt: 'Start plan first.',
        servers: ['tickets'],
        model: null,
        maxTurns: 30,
        subagents: [
          subagent('plan', 1, 'Splits the question into directions', null),
          subagent('gather', 5, 'Gathers data for a direction'),
          subagent('answer', 2, 'Writes the answer'),
        ],
        finalSubagent,
        listDelegation: true,
        selfLearning: false,
        scripts: [],
        procedures: [],
        skills: [],
      },
    },
    name: 'Deep research',
    subagent: null,
    model: SONNET,
  };
}

const TEAM_LINES = [
  'plan (up to 1 runs): Splits the question into directions',
  'gather (up to 5 runs): Gathers data for a direction',
  'answer (up to 2 runs): Writes the answer',
  'general-purpose (up to 20 runs): A subagent with the deep agent’s own model and tools: call it for a separate piece of work no other subagent fits.',
];

const GENERAL_PURPOSE_PROMPT =
  'Do the assignment yourself with the tools you have. The deep agent that gave it sees only your last message, so put the whole result in it.';

/** The definition of a team member's start; `null` — the name is not in the team. */
function memberDefinition(deep: RunStart, name: string): RunDefinition | null {
  const run = subagentStart(deep, { subagent: name, name });
  return run === null ? null : runDefinition(run);
}

describe('runDefinition', () => {
  it.each<{
    case: string;
    definition: () => RunDefinition | null;
    expected: RunDefinition | null;
  }>([
    {
      case: 'a deep agent with a final subagent: its prompt, the rules with the list rules, then the final rule',
      definition: () => runDefinition(deepAgent('answer')),
      expected: {
        name: 'Deep research',
        prompt: expect.stringMatching(
          /^Start plan first\.\n\nYou are a deep agent working for a user: .*\n\nWhen the same work has to be done for many items, .*\n\nThe report document is written by answer, never by you\. The answer is the last message of answer given a single task: after it has finished, end with a short text without tool calls\.$/s,
        ),
        model: SONNET,
        maxTurns: 30,
        tools: ['task', ...NOTEPAD_TOOLS],
        servers: ['tickets'],
        startable: TEAM_LINES,
        agents: [],
        listDelegation: true,
        scripts: [],
        skills: [],
      },
    },
    {
      // a member without a model runs on the deep agent's conversation model, not the system one.
      case: 'a team member without a model takes the deep agent’s',
      definition: () => memberDefinition(deepAgent('answer'), 'plan'),
      expected: {
        name: 'plan',
        prompt: 'You are plan.',
        model: SONNET,
        maxTurns: 6,
        tools: SUBAGENT_NOTEPAD,
        servers: [],
        startable: [],
        agents: [],
        listDelegation: false,
        scripts: [],
        skills: [],
      },
    },
    {
      case: 'the final subagent is told to write the report document',
      definition: () => memberDefinition(deepAgent('answer'), 'answer'),
      expected: {
        name: 'answer',
        prompt:
          'You are answer.\n\nWrite the full result for the user as a notepad document marked as the report, a large one in parts. This document is required even when the answer is one line: it is the result of the run. Create it before your last message; when the run already has a report, change that one, never create a second. Keep that message short and name the document in it.',
        model: HAIKU,
        maxTurns: 6,
        tools: SUBAGENT_NOTEPAD,
        servers: [],
        startable: [],
        agents: [],
        listDelegation: false,
        scripts: [],
        skills: [],
      },
    },
    {
      // general-purpose works on the deep agent's model, servers and maxTurns.
      case: 'general-purpose taken from the deep agent',
      definition: () =>
        memberDefinition(deepAgent('answer'), 'general-purpose'),
      expected: {
        name: 'general-purpose',
        prompt: GENERAL_PURPOSE_PROMPT,
        model: SONNET,
        maxTurns: 30,
        tools: SUBAGENT_NOTEPAD,
        servers: ['tickets'],
        startable: [],
        agents: [],
        listDelegation: false,
        scripts: [],
        skills: [],
      },
    },
  ])('$case', ({ definition, expected }) => {
    expect(definition()).toEqual(expected);
  });
});
