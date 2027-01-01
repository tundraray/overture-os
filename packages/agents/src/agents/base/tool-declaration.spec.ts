import { z } from 'zod';

import { silentLogger } from '@overture-os/common/testing';
import {
  NOTEPAD_TOOLS,
  TASK_LIST_TOOLS,
  type AgentVersion,
  type DeepAgentContent,
} from '@overture-os/contracts';
import {
  Db,
  McpAccountsRepository,
  McpServersRepository,
} from '@overture-os/db';
import type { StepContext } from '@overture-os/runtime';

import type { RunStart } from '../../session/run-start';
import type { Session } from '../../session/sessions';
import {
  subagentStart,
  type DeepAgentVersion,
} from '../../start/deep-definition';
import { type RecordHeader } from '../../start/record-library';
import { emptyDatabase } from '../../testing';
import { createConnectServerTool } from '../../tools/connect-server';
import type { AgentTool } from '../../tools/tool';
import { ToolRegistry } from '../../tools/tool-registry';
import { Agent } from '../agent';
import { ChatAgent } from '../chat/chat-agent';
import { DeepAgent } from '../deep/deep-agent';

import type { AgentTask } from './base-agent';
import type { ModelAgent } from './model-agent';
import { assembleTurnTools, stepToolsOf } from './step/turn-tools';

const OWNER = 'user-1';
const MODEL = 'anthropic/claude-haiku-5-5';

const CTX = {
  ownerId: OWNER,
  taskId: 'agent-1',
  logger: silentLogger,
} as unknown as StepContext;

// A declaration reads only the version its session names; the chat's listing also reads the owner's sessions.
const DB = new Db(emptyDatabase());

const TASK: AgentTask = {
  taskId: CTX.taskId,
  rootId: CTX.taskId,
  parentId: null,
  ownerId: OWNER,
  depth: 0,
  type: 'stub',
  input: {},
};

/** The depth limit of the runtime tools' stub. */
const MAX_DEPTH = 3;

/** What the start of a root on the run reads: its session, an empty history and the run's version. */
function depsOf(run: RunStart): Partial<ModelAgent> {
  const session = {
    taskId: TASK.taskId,
    parentId: null,
    ownerId: OWNER,
    versionId: run.version.id,
    name: run.name,
    origin: { subagent: run.subagent },
    model: run.model,
    forkedThroughSeq: null,
  } as unknown as Session;

  return {
    sessions: { get: async () => session },
    conversationRows: {
      recordCounts: async () => [],
      requestStart: async () => null,
    },
    history: { visible: async () => [] },
    library: { version: async () => run.version },
    config: { maxDepth: MAX_DEPTH },
    logger: silentLogger,
    startTrainer: { tools: [] },
  } as unknown as Partial<ModelAgent>;
}

/** The agent of each class started on a run: a declaration is data of the run its session names. */
type AgentOf = (run: RunStart) => Promise<ModelAgent>;

async function started(
  agent: ModelAgent,
  run: RunStart,
  task: AgentTask = TASK,
): Promise<ModelAgent> {
  Object.assign(agent, depsOf(run));
  await agent.start(task);
  return agent;
}

const CHAT: AgentOf = (run) => started(new ChatAgent(), run);
const AGENT: AgentOf = (run) => started(new Agent(), run);

const AGENT_AT_LIMIT: AgentOf = (run) =>
  started(new Agent(), run, { ...TASK, depth: MAX_DEPTH });

const DEEP: AgentOf = (run) => started(new DeepAgent(), run);

function stubTool(name: string, rootOnly = false): AgentTool {
  return {
    name,
    description: `${name} stub`,
    argsSchema: z.object({}),
    mode: 'outside',
    ...(rootOnly ? { rootOnly } : {}),
    execute: async () => ({ kind: 'done', outcome: 'success', text: '' }),
  };
}

const AGENT_ID = '00000000-0000-4000-8000-000000000001';
const VERSION_ID = '00000000-0000-4000-8000-000000000002';

function agentRun(): RunStart {
  const version: AgentVersion = {
    id: VERSION_ID,
    agentId: AGENT_ID,
    number: 1,
    personalOwnerId: null,
    kind: 'agent',
    content: {
      executor: 'model',
      prompt: 'Help.',
      servers: [],
      model: MODEL,
      maxTurns: 10,
      agents: [],
      tools: ['start_agent', 'list_agents'],
      skills: [],
    },
  };

  return { version, name: 'Helper', subagent: null, model: MODEL };
}

const DEEP_CONTENT: DeepAgentContent = {
  prompt: 'Research.',
  servers: [],
  model: MODEL,
  maxTurns: 10,
  subagents: [
    {
      name: 'searcher',
      description: 'Searches',
      prompt: 'Search.',
      servers: [],
      model: MODEL,
      maxTurns: 5,
      maxRuns: 2,
    },
  ],
  finalSubagent: null,
  listDelegation: true,
  selfLearning: false,
  scripts: [],
  procedures: [],
  skills: [],
};

function deepRun(content: DeepAgentContent): RunStart {
  const version: DeepAgentVersion = {
    id: VERSION_ID,
    agentId: AGENT_ID,
    number: 1,
    personalOwnerId: null,
    kind: 'deep_agent',
    content,
  };

  return { version, name: 'Research', subagent: null, model: MODEL };
}

const DEEP_AGENT = deepRun(DEEP_CONTENT);

const SUBAGENT = subagentStart(DEEP_AGENT, {
  subagent: 'searcher',
  name: 'searcher',
});

if (SUBAGENT === null) {
  throw new Error('the deep agent has the subagent searcher');
}

/**
 * The tools of a turn: what the agent declares for its run from the turn's list — empty here, the owner has no
 * records — selected in the three groups of stubs.
 */
async function toolsOf(agentOf: AgentOf, run: RunStart) {
  const agent = Object.assign(await agentOf(run), {
    library: {
      listVisible: async () => [],
    } as unknown as ModelAgent['library'],
    registry: registryOfStubs(),
    runtimeTools: {
      tools: [
        ...[
          ...TASK_LIST_TOOLS,
          'start_agent',
          'message_agent',
          'list_agents',
          'read_agent_history',
          'stop_agent',
        ].map((name) => stubTool(name)),
        stubTool('start_deep_agent', true),
      ],
      maxDepth: MAX_DEPTH,
    },
    ownTools: {
      named: [...NOTEPAD_TOOLS, 'ask_user'].map((name) => stubTool(name)),
      reading: [],
      files: [],
      codeRun: {
        runCodeTool: stubTool('run_code'),
        scriptTool: (_script: unknown, name: string) => stubTool(name),
      },
    },
  });

  const turn = await assembleTurnTools(agent, CTX);
  return turn.tools;
}

describe('the root alone gets the root tools; every kind has the task tools and, with no plugin on, load_tools', () => {
  it.each<[string, AgentOf, RunStart, readonly string[]]>([
    // the chat gets the subagent's notepad, without the past documents.
    [
      "a conversation's root",
      CHAT,
      agentRun(),
      [
        'start_agent',
        'list_agents',
        'read_agent_history',
        ...TASK_LIST_TOOLS,
        'start_deep_agent',
        'ask_user',
        'present',
        'notepad_create',
        'notepad_append',
        'notepad_replace',
        'notepad_read',
        'notepad_list',
        'run_code',
        'list_records',
        'load_tools',
      ],
    ],
    [
      'a child agent',
      AGENT,
      agentRun(),
      [
        'start_agent',
        'list_agents',
        'read_agent_history',
        ...TASK_LIST_TOOLS,
        'ask_user',
        'run_code',
        'load_tools',
      ],
    ],
    [
      'a child agent at the depth limit: no start tool',
      AGENT_AT_LIMIT,
      agentRun(),
      [
        'list_agents',
        'read_agent_history',
        ...TASK_LIST_TOOLS,
        'ask_user',
        'run_code',
        'load_tools',
      ],
    ],
    // a subagent writes in its deep agent's notepad, without the past documents.
    [
      'a subagent',
      AGENT,
      SUBAGENT,
      [
        ...TASK_LIST_TOOLS,
        'notepad_create',
        'notepad_append',
        'notepad_replace',
        'notepad_read',
        'notepad_list',
        'ask_user',
        'run_code',
        'load_tools',
      ],
    ],
    // a deep agent gives work only through task.
    [
      'a deep agent',
      DEEP,
      DEEP_AGENT,
      [
        ...TASK_LIST_TOOLS,
        'task',
        ...NOTEPAD_TOOLS,
        'ask_user',
        'run_code',
        'load_tools',
      ],
    ],
  ])('%s', async (_, agent, run, expected) => {
    const tools = await toolsOf(agent, run);

    expect(tools.map((tool) => tool.name)).toEqual(expected);
  });
});

/** The registry with one external tool `apps/api` registers for the root. */
function registryOfStubs() {
  const registry = new ToolRegistry(
    new McpServersRepository(DB),
    new McpAccountsRepository(DB),
    {
      tools: async () => ({ kind: 'allowed', allows: () => true }),
    },
  );

  registry.register(stubTool('list_records', true));
  return registry;
}

const TRIAGE: RecordHeader = {
  id: '00000000-0000-4000-8000-000000000501',
  kind: 'agent',
  name: 'Triage',
  description: 'Sorts the incidents',
  version: 1,
  versionId: '00000000-0000-4000-8000-000000000502',
  builtinKey: null,
  author: { id: OWNER, name: 'Boris' },
  mine: true,
  shared: false,
  offerInChat: false,
};

const NO_HISTORY = { entries: [], lastSeq: 0 };

/** The agent with a stubbed library, registry and runtime tools, and a real `connect_server`. */
function withTools(
  agent: ModelAgent,
  deps: {
    readonly registry: ModelAgent['registry'];
    readonly visible?: () => RecordHeader[];
  },
): ModelAgent {
  return Object.assign(agent, {
    library: {
      listVisible: async () => deps.visible?.() ?? [],
      skills: async () => [],
    } as unknown as ModelAgent['library'],
    registry: deps.registry,
    runtimeTools: { tools: [stubTool('start_agent')], maxDepth: MAX_DEPTH },
    ownTools: {
      named: [stubTool('ask_user'), stubTool('read_skill')],
      reading: [],
      files: [],
      codeRun: {
        runCodeTool: stubTool('run_code'),
        scriptTool: () => stubTool('script'),
      },
      connectServer: createConnectServerTool({
        accounts: { connectCard: async () => undefined },
        logger: silentLogger,
      }),
    } as unknown as ModelAgent['ownTools'],
  });
}

// Red if the owner's list is frozen at the turn's start, so "create agent X, then start_agent X" starts a temporary X.
it('an agent created after the tools were assembled is in the next step list and among the agents to start', async () => {
  let visible: RecordHeader[] = [];

  const agent = withTools(await CHAT(agentRun()), {
    registry: registryOfStubs(),
    visible: () => visible,
  });

  const turn = await assembleTurnTools(agent, CTX);
  visible = [TRIAGE];

  const step = await stepToolsOf(agent, CTX, turn, NO_HISTORY);

  expect({
    listed: step.listed.map((header) => header.name),
    tools: step.tools.map((tool) => tool.name),
    agents: (await agent.catalogueLines(CTX, step.listed)).agents,
  }).toEqual({
    listed: ['Triage'],
    tools: turn.tools.map((tool) => tool.name),
    agents: ['Triage (yours) — Sorts the incidents'],
  });
});
