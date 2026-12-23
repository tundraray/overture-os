import { createLogger } from '@overture-os/common';
import {
  type AgentVersion,
  type DeepAgentContent,
  NOTEPAD_TOOLS,
  TASK_LIST_TOOLS,
} from '@overture-os/contracts';
import { type RecordHeader } from '../start/record-library';
import {
  McpAccountsRepository,
  McpServersRepository,
  type Database,
  Db,
} from '@overture-os/db';
import type { StepContext } from '@overture-os/runtime';
import { z } from 'zod';

import { DeepAgent } from '../deep/deep-agent';
import { type DeepAgentVersion, subagentStart } from '../deep/deep-definition';
import type { McpTool } from '../mcp/mcp-tool';
import type { HistoryEntry } from '../session/history-entries';
import type { Session } from '../session/sessions';
import type { RunStart } from '../start/run-definition';
import { createConnectServerTool } from '../tools/connect-server';
import type { AgentTool } from '../tools/tool';
import {
  type McpSessionTool,
  sessionToolOf,
  ToolRegistry,
} from '../tools/tool-registry';
import { Agent } from './agent';
import type { AgentTask, BaseAgent } from './base-agent';
import { ChatAgent } from './chat-agent';
import { catalogueSections } from './step/catalogue-sections';
import { assembleTurnTools, stepToolsOf } from './step/turn-tools';

// design-runtime.md KD-6, Invariant 4, UC-E6, AC-18.4 (rule): the root's tools — the runtime tool
// `start_deep_agent` and a tool `apps/api` registers — go to a session without a parent only; a child agent, a subagent and a deep agent get
// none of them. deep-agents design-task-list.md KD-2: every kind has the four task tools. tool-declaration.md: at the depth limit
// an agent gets no start tool. The turn's tools are the three groups in order: runtime, own, external.
const OWNER = 'user-1';
const MODEL = 'anthropic/claude-haiku-5-5';
const SILENT = createLogger({ sinks: [], minLevel: 'error' });
const CTX = {
  ownerId: OWNER,
  taskId: 'agent-1',
  logger: SILENT,
} as unknown as StepContext;

/** A database whose every query resolves to no rows: the owner has no sessions yet. */
function emptyDatabase(): Database {
  const query: object = new Proxy(() => {}, {
    get: (_target, property) =>
      property === 'then'
        ? (resolve: (rows: unknown[]) => void) => resolve([])
        : query,
    apply: () => query,
  });
  return query as Database;
}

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
function depsOf(run: RunStart): Partial<BaseAgent> {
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
    logger: SILENT,
    startTrainer: { tools: [] },
  } as unknown as Partial<BaseAgent>;
}
/** The agent of each class started on a run: a declaration is data of the run its session names. */
type AgentOf = (run: RunStart) => Promise<BaseAgent>;
async function started(
  agent: BaseAgent,
  run: RunStart,
  task: AgentTask = TASK,
): Promise<BaseAgent> {
  Object.assign(agent, depsOf(run));
  await agent.start(task);
  return agent;
}
const CHAT: AgentOf = (run) => started(new ChatAgent(), run);
const TASK_CHAT: AgentOf = (run) =>
  started(new ChatAgent(), run, { ...TASK, input: { trackerTask: true } });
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
if (SUBAGENT === null)
  throw new Error('the deep agent has the subagent searcher');

/**
 * The tools of a turn: what the agent declares for its run from the turn's list — empty here, the owner has no
 * records — selected in the three groups of stubs.
 */
async function toolsOf(agentOf: AgentOf, run: RunStart) {
  const agent = Object.assign(await agentOf(run), {
    library: {
      listVisible: async () => [],
    } as unknown as BaseAgent['library'],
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

describe('the root alone gets the root tools; every kind has the task tools', () => {
  it.each<[string, AgentOf, RunStart, readonly string[]]>([
    // document-coediting KD-6: the chat gets the subagent's notepad, without the past documents.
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
        'manage_task',
        'list_records',
      ],
    ],
    // tracker-chat design-core.md KD-1: a tracker task's conversation reports with tracker_report and manages no task.
    [
      "a tracker task's conversation",
      TASK_CHAT,
      agentRun(),
      [
        'start_agent',
        'list_agents',
        'read_agent_history',
        ...TASK_LIST_TOOLS,
        'start_deep_agent',
        'ask_user',
        'notepad_create',
        'notepad_append',
        'notepad_replace',
        'notepad_read',
        'notepad_list',
        'run_code',
        'tracker_report',
        'list_records',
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
      ],
    ],
    // design-notepad.md KD-3: a subagent writes in its deep agent's notepad, without the past documents.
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
      ],
    ],
    // deep-agents/design-task.md KD-6: a deep agent gives work only through task.
    [
      'a deep agent',
      DEEP,
      DEEP_AGENT,
      [...TASK_LIST_TOOLS, 'task', ...NOTEPAD_TOOLS, 'ask_user', 'run_code'],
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
  registry.register(stubTool('manage_task'));
  registry.register(stubTool('tracker_report'));
  return registry;
}

// deep-agents/design-task.md AC-24.1, DC-6 — data of the version: the list fields exist only with the list form on.
describe("a deep agent's task follows its version", () => {
  async function taskOf(content: Partial<DeepAgentContent>) {
    const run = deepRun({ ...DEEP_CONTENT, ...content });
    const task = (await toolsOf(DEEP, run)).find(
      (tool) => tool.name === 'task',
    );
    if (task?.kind !== 'own') throw new Error('the deep agent has no task');
    return task;
  }
  const LIST = { subagentType: 'searcher', instruction: 'Find', items: ['a'] };

  it.each<[string, Partial<DeepAgentContent>, object, boolean]>([
    [
      'the list form on takes instruction and items',
      { listDelegation: true },
      LIST,
      true,
    ],
    ['the list form off refuses them', { listDelegation: false }, LIST, false],
  ])('%s', async (_, content, args, accepted) => {
    expect((await taskOf(content)).inputSchema.safeParse(args).success).toBe(
      accepted,
    );
  });
});

const TRIAGE: RecordHeader = {
  id: '00000000-0000-4000-8000-000000000501',
  kind: 'agent',
  name: 'Triage',
  description: 'Sorts the incidents',
  version: 1,
  versionId: '00000000-0000-4000-8000-000000000502',
  builtinKey: null,
  author: { id: OWNER, name: 'Boris', disabled: false },
  mine: true,
  shared: false,
  offerInChat: false,
};

const NO_HISTORY = { entries: [], lastSeq: 0 };

/** The agent with a stubbed library, registry and runtime tools, and a real `connect_server`. */
function withTools(
  agent: BaseAgent,
  deps: {
    readonly registry: BaseAgent['registry'];
    readonly visible?: () => RecordHeader[];
  },
): BaseAgent {
  return Object.assign(agent, {
    library: {
      listVisible: async () => deps.visible?.() ?? [],
      skills: async () => [],
    } as unknown as BaseAgent['library'],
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
        logger: SILENT,
      }),
    } as unknown as BaseAgent['ownTools'],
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

// Red if the first right, connection or skill of the owner changes the list of tools.
it('an agent with declared servers has load_tools, connect_server and read_skill before its owner may use any of them, and no list names anything', async () => {
  const run = agentRun();
  if (run.version.kind !== 'agent') throw new Error('not an agent');
  const agent = withTools(
    await AGENT({
      ...run,
      version: {
        ...run.version,
        content: { ...run.version.content, servers: ['*'] },
      },
    }),
    {
      registry: {
        toolsFor: async () => ({ tools: [], connectable: [] }),
      } as unknown as BaseAgent['registry'],
    },
  );

  const turn = await assembleTurnTools(agent, CTX);
  const step = await stepToolsOf(agent, CTX, turn, NO_HISTORY);

  expect(step.offered.map((tool) => tool.name)).toEqual([
    'start_agent',
    'ask_user',
    'read_skill',
    'run_code',
    'load_tools',
    'connect_server',
  ]);
  expect(
    catalogueSections({
      lines: await agent.catalogueLines(CTX, step.listed),
      tools: step,
      connectable: turn.connectable,
    }),
  ).toEqual([]);
});

// A step shows the model a deferred tool only after a successful `load_tools` of the history it sees — the fork's prefix
// included — named it: at the end, in the order of first loading, each once and only while the step still has the tool.
// Red if the set a call runs from is narrowed to the show, the fork's prefix is lost, the loaded are out of order or
// twice, or a tool without a right is shown or may be loaded.
describe('a step shows the loaded deferred tools, may load all it has, and runs a call of any', () => {
  function mcpTool(tool: string): McpSessionTool {
    return {
      kind: 'external',
      name: `mcp__logs__${tool}`,
      description: `${tool} the logs\nDetails.`,
      inputSchema: { type: 'object', properties: {} },
      mcp: { server: 'logs', tool, readOnly: true } as McpTool,
      serverNote: '',
    };
  }
  const SEARCH = mcpTool('search');
  const TAIL = mcpTool('tail');
  let seq = 0;
  function loadToolsResult(
    names: string[],
    outcome: 'success' | 'refused' = 'success',
  ): HistoryEntry {
    seq += 1;
    return {
      seq,
      kind: 'tool_result',
      createdAt: new Date(0),
      content: {
        callId: `call-${seq}`,
        tool: 'load_tools',
        server: null,
        args: { names },
        outcome,
        refusalReason: null,
        refusalDetail: null,
        text: '',
        startedAt: null,
        finishedAt: null,
        sources: [],
        file: null,
      },
    };
  }

  it.each<
    [
      string,
      McpSessionTool[],
      { prefix?: HistoryEntry[]; entries: HistoryEntry[] },
      { shown: string[]; loadable: string[] },
    ]
  >([
    [
      'nothing loaded: no deferred tool is shown, all may be loaded',
      [SEARCH, TAIL],
      { entries: [] },
      { shown: [], loadable: [SEARCH.name, TAIL.name] },
    ],
    [
      'loaded in the fork prefix and the own history, one name twice, a refused load ignored',
      [SEARCH, TAIL],
      {
        prefix: [loadToolsResult([TAIL.name])],
        entries: [
          loadToolsResult([SEARCH.name], 'refused'),
          loadToolsResult([SEARCH.name, TAIL.name]),
        ],
      },
      {
        shown: [TAIL.name, SEARCH.name],
        loadable: [SEARCH.name, TAIL.name],
      },
    ],
    [
      'a loaded name the step no longer has is neither shown nor loadable',
      [SEARCH],
      { entries: [loadToolsResult([TAIL.name])] },
      { shown: [], loadable: [SEARCH.name] },
    ],
  ])('%s', async (_, mcpTools, history, { shown, loadable }) => {
    const agent = withTools(await CHAT(agentRun()), {
      registry: registryOfStubs(),
    });
    const askUser = sessionToolOf(
      stubTool('ask_user'),
      'own',
      agent.declaration,
    );

    const step = await stepToolsOf(
      agent,
      CTX,
      { tools: [askUser, ...mcpTools] },
      {
        ...(history.prefix === undefined
          ? {}
          : { forkPrefix: { throughSeq: seq, entries: history.prefix } }),
        entries: history.entries,
        lastSeq: seq,
      },
    );

    expect({
      offered: step.offered.map((tool) => tool.name),
      loadable: step.loadable.map((tool) => tool.name),
      tools: step.tools.map((tool) => tool.name),
    }).toEqual({
      offered: ['ask_user', ...shown],
      loadable,
      tools: ['ask_user', ...mcpTools.map((tool) => tool.name)],
    });
  });
});
