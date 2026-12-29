import type { AgentVersion, RunOrigin } from '@overture-os/contracts';

import type { AgentView } from '../session/agent-view';
import { AgentsError } from '../errors';
import type { AgentHistoryEntry } from '../operations/agent-sessions';
import { type DeepAgentRunSessions, readDeepAgentRun } from './deep-agent-run';

const OWNER = 'owner-a';
const RUN = 'deep-agent-1';
const DEEP_AGENT_ID = '0b7c6a52-3f5e-4d6a-9a43-2f1e8c0d9b11';
const MODEL = 'anthropic/claude-haiku-5-5';

const deepAgentOrigin: RunOrigin = {
  recordId: DEEP_AGENT_ID,
  kind: 'deep_agent',
  version: 3,
  name: 'Demo research',
  author: { id: '5f0e2d1c-8b7a-4c69-9e58-d4c3b2a1f0e9', name: 'Anna' },
  builtinKey: null,
  subagent: null,
};

function subagent(name: string, maxRuns: number) {
  return {
    name,
    description: `${name} description`,
    prompt: `Be ${name}.`,
    servers: [],
    model: MODEL,
    maxTurns: 5,
    maxRuns,
  };
}

const deepAgentVersion: AgentVersion = {
  id: '7d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e6',
  agentId: DEEP_AGENT_ID,
  number: 3,
  personalOwnerId: null,
  kind: 'deep_agent',
  content: {
    prompt: 'Research.',
    servers: [],
    model: MODEL,
    maxTurns: 20,
    subagents: [
      subagent('gather', 2),
      subagent('check', 1),
      subagent('answer', 1),
    ],
    finalSubagent: 'answer',
    listDelegation: true,
    selfLearning: false,
    scripts: [],
    procedures: [],
    skills: [],
  },
};

function agentView(
  agentId: string,
  parentId: string | null,
  subagentName: string | null,
): AgentView {
  return {
    agentId,
    parentId,
    rootId: 'chat-1',
    depth: parentId === null ? 0 : parentId === RUN ? 2 : 1,
    name: subagentName ?? 'Demo research',
    origin:
      subagentName === null
        ? deepAgentOrigin
        : { ...deepAgentOrigin, subagent: subagentName },
    firstRun: false,
    description: `${subagentName ?? 'run'} step`,
    model: MODEL,
    status: 'completed',
    failureReason: null,
    waitReason: null,
    forkedFrom: null,
    createdAt: new Date('2026-11-14T10:00:00Z'),
    finishedAt: new Date('2026-11-14T10:05:00Z'),
  };
}

const chat = { ...agentView('chat-1', null, null), origin: null, name: 'Chat' };
const deepAgent = { ...agentView(RUN, 'chat-1', null), depth: 1 };
const gather = agentView('gather-1', RUN, 'gather');

const briefTask: AgentHistoryEntry = {
  seq: 1,
  kind: 'task',
  createdAt: new Date('2026-11-14T10:00:00Z'),
  content: {
    text: JSON.stringify({
      question: 'Why did checkout errors rise on Monday?',
      boundaries: 'Last 7 days',
      result: 'A list of causes',
    }),
    tools: [],
    schedule: null,
    sentAt: null,
    files: [],
    mentions: [],
    context: null,
  },
};

/** What the run's task names: its version and the team member it is; `null` — not an agent. */
type RunVersion = Awaited<ReturnType<DeepAgentRunSessions['version']>>;

const deepAgentRun: RunVersion = { version: deepAgentVersion, subagent: null };

function sessionsOver(
  get: () => Promise<AgentView>,
  run: RunVersion = deepAgentRun,
): DeepAgentRunSessions {
  return {
    get,
    version: async () => run,
    history: async () => [briefTask],
  };
}

describe('the run view maps a deep agent to DeepAgentRun and refuses everything else alike', () => {
  it('shows the record the run started from and the brief of its first history entry', async () => {
    const view = await readDeepAgentRun(
      sessionsOver(async () => deepAgent),
      RUN,
      OWNER,
    );

    expect(view).toEqual({
      origin: deepAgentOrigin,
      brief: {
        question: 'Why did checkout errors rise on Monday?',
        boundaries: 'Last 7 days',
        result: 'A list of causes',
      },
    });
  });

  // Isolation: a team member on its deep agent's version, a task that is not an agent, a missing and another
  // owner's agent are refused alike.
  it.each<[string, () => Promise<AgentView>, RunVersion]>([
    [
      'a subagent',
      async () => gather,
      { version: deepAgentVersion, subagent: 'gather' },
    ],
    ['a task that is not an agent', async () => chat, null],
    [
      'a missing or another owner’s agent (AGENT_NOT_FOUND)',
      async () => {
        throw new AgentsError('AGENT_NOT_FOUND', `Agent ${RUN} is not found`);
      },
      deepAgentRun,
    ],
  ])('refuses %s with RUN_NOT_FOUND', async (_case, get, run) => {
    const refusal = await readDeepAgentRun(
      sessionsOver(get, run),
      RUN,
      OWNER,
    ).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(AgentsError);
    expect(refusal).toMatchObject({
      code: 'RUN_NOT_FOUND',
      message: 'Deep agent run deep-agent-1 is not found',
    });
  });
});
