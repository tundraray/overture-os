import { createLogger } from '@overture-os/common';
import {
  type AgentVersion,
  type DeepAgentContent,
  NOTEPAD_TOOLS,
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
import { TASK_LIST_TOOLS } from '../tools/task-list/task-list-tools';
import { createConnectServerTool } from '../tools/connect-server';
import type { AgentTool } from '../tools/tool';
import {
  type ConnectableServer,
  type McpSessionTool,
  sessionToolOf,
  ToolRegistry,
} from '../tools/tool-registry';
import { Agent } from './agent';
import type { AgentTask, BaseAgent } from './base-agent';
import { ChatAgent } from './chat-agent';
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
    conversationRows: { recordCounts: async () => [] },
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

// deep-agents/design-task.md AC-20.1, AC-20.2, AC-24.1, DC-6 — data of the version: task lists the version's
// subagents and general-purpose with their limits; the list fields exist only with the list form on, and any other
// key is refused.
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

  it('names the subagents of the record and general-purpose with their limits', async () => {
    const task = await taskOf({});

    expect(task.description.split('\n').slice(-3)).toEqual([
      'Subagents you may call (subagentType):',
      '- searcher (up to 2 runs): Searches',
      '- general-purpose (up to 20 runs): A subagent with the deep agent’s own model and tools: call it for a separate piece of work no other subagent fits.',
    ]);
  });

  it.each<[string, Partial<DeepAgentContent>, object, boolean]>([
    [
      'the list form on takes instruction and items',
      { listDelegation: true },
      LIST,
      true,
    ],
    ['the list form off refuses them', { listDelegation: false }, LIST, false],
    [
      'a key outside the schema is refused',
      {},
      { subagentType: 'searcher', description: 'Do it', note: 'x' },
      false,
    ],
  ])('%s', async (_, content, args, accepted) => {
    expect((await taskOf(content)).inputSchema.safeParse(args).success).toBe(
      accepted,
    );
  });
});

// plugins design-skills.md KD-2 (AC-01.2, AC-02.1): every session kind - the chat, an agent, a subagent, a deep agent -
// offers `read_skill` from the step's list alone: only while the list holds a skill. The catalogue's lines are rows of
// `chat-listing.spec.ts`.
// Catches: a kind that keeps `read_skill` without a skill in the list, or drops it with one.
describe('every session kind offers read_skill only while the step list holds a skill', () => {
  const skillHeader = (
    n: number,
    name: string,
    offerInChat: boolean,
  ): RecordHeader => ({
    id: `00000000-0000-4000-8000-00000000030${n}`,
    kind: 'skill',
    name,
    description: `When ${name}`,
    version: 1,
    versionId: `00000000-0000-4000-8000-00000000040${n}`,
    builtinKey: null,
    author: { id: OWNER, name: 'Boris', disabled: false },
    mine: true,
    shared: false,
    offerInChat,
  });
  const WITH_SKILLS = [
    skillHeader(1, 'Reconcile', true),
    skillHeader(2, 'Manual', false),
  ];

  it.each<[string, AgentOf, RunStart]>([
    ['the chat', CHAT, agentRun()],
    ['an agent', AGENT, agentRun()],
    ['a subagent', AGENT, SUBAGENT],
    ['a deep agent', DEEP, DEEP_AGENT],
  ])('%s', async (_, agentOf, run) => {
    const agent = await agentOf(run);
    const withSkills = await agent.offeredDeclaration(CTX, WITH_SKILLS);
    const without = await agent.offeredDeclaration(CTX, []);

    expect([
      withSkills.tools.includes('read_skill'),
      without.tools.includes('read_skill'),
    ]).toEqual([true, false]);
  });
});

// Records are data, the tool list is the turn's (tool-declaration.md): a record the owner's list gains after the turn
// was assembled - an agent created earlier in the same turn - is in a later step's list, which a start by name picks
// from (`ToolCaller.listed`), and in the start tool's description, while the step keeps the turn's set of tools.
// Catches: the owner's list frozen at the turn's start, so "create agent X, then start_agent X" starts a temporary X.
describe("a step reads the owner's list anew and keeps the turn's tools", () => {
  it('an agent created after the turn started is in the next step list and in the start tool description', async () => {
    const created: RecordHeader = {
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
    let visible: RecordHeader[] = [];
    const startAgent: AgentTool = {
      ...stubTool('start_agent'),
      describe: ({ startable }) => ({
        description: `Starts: ${(startable ?? []).join('; ')}`,
      }),
    };
    const deps = {
      library: {
        listVisible: async () => visible,
        skills: async () => [],
      } as unknown as BaseAgent['library'],
      registry: registryOfStubs(),
      runtimeTools: { tools: [startAgent], maxDepth: MAX_DEPTH },
      ownTools: {
        named: [],
        reading: [],
        files: [],
        codeRun: {
          runCodeTool: stubTool('run_code'),
          scriptTool: () => stubTool('script'),
        },
      } as unknown as BaseAgent['ownTools'],
    };
    const agent = Object.assign(await CHAT(agentRun()), deps);
    const turn = await assembleTurnTools(agent, CTX);
    visible = [created];

    const step = await stepToolsOf(agent, CTX, turn, {
      entries: [],
      lastSeq: 0,
    });

    expect({
      listed: step.listed.map((header) => header.name),
      tools: step.tools.map((tool) => tool.name),
      startAgent: step.tools.find((tool) => tool.name === 'start_agent')
        ?.description,
    }).toEqual({
      listed: ['Triage'],
      tools: turn.tools.map((tool) => tool.name),
      startAgent: 'Starts: Triage (yours) — Sorts the incidents',
    });
  });
});

// deferred-tools design-agents.md KD-2–KD-5 (AC-01.1, AC-01.3, AC-03.2, AC-03.3, AC-02.4, AC-04.2, AC-05.1, AC-06.1):
// a step shows the model its MCP tools only as the catalogue of `load_tools`, and those a successful `load_tools` of
// the history the model sees — the fork's prefix included — loaded, at the end, in the order of first loading, each
// once and only while the step still has them; a call runs from every tool of the step. personal-token KD-2: with a
// server the owner may connect, `connect_server` stands next to `load_tools` and names it; without one it is absent.
// Catches: the set a call runs from narrowed to the show, the fork's prefix lost, the loaded out of the order of first
// loading or twice, a tool without a right in the show or the catalogue, `load_tools` without an MCP tool,
// `connect_server` without a server to connect.
describe('a step shows its MCP tools by the catalogue and the loaded ones, and runs a call of any', () => {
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
        file: null,
      },
    };
  }
  const RULE_LINES = 3;
  const TRACKER: ConnectableServer = {
    server: 'tracker',
    url: 'https://tracker.test/mcp',
    note: 'Tasks of the team',
  };

  it.each<
    [
      string,
      McpSessionTool[],
      {
        prefix?: HistoryEntry[];
        entries: HistoryEntry[];
        connectable?: ConnectableServer[];
      },
      {
        offered: string[];
        tools: string[];
        catalogue: string[] | null;
        connectLines?: string[];
      },
    ]
  >([
    [
      'nothing loaded: the show holds no MCP tool, the catalogue and the run set hold all',
      [SEARCH, TAIL],
      { entries: [] },
      {
        offered: ['ask_user', 'load_tools'],
        tools: [
          'ask_user',
          'mcp__logs__search',
          'mcp__logs__tail',
          'load_tools',
        ],
        catalogue: [
          '- mcp__logs__search — search the logs',
          '- mcp__logs__tail — tail the logs',
        ],
      },
    ],
    [
      'loaded in the fork prefix and the own history, one name twice, a refused load ignored',
      [SEARCH, TAIL],
      {
        prefix: [loadToolsResult(['mcp__logs__tail'])],
        entries: [
          loadToolsResult(['mcp__logs__search'], 'refused'),
          loadToolsResult(['mcp__logs__search', 'mcp__logs__tail']),
        ],
      },
      {
        offered: [
          'ask_user',
          'load_tools',
          'mcp__logs__tail',
          'mcp__logs__search',
        ],
        tools: [
          'ask_user',
          'mcp__logs__search',
          'mcp__logs__tail',
          'load_tools',
        ],
        catalogue: [
          '- mcp__logs__search — search the logs',
          '- mcp__logs__tail — tail the logs',
        ],
      },
    ],
    [
      'a loaded name the step no longer has is neither in the catalogue nor in the show',
      [SEARCH],
      { entries: [loadToolsResult(['mcp__logs__tail'])] },
      {
        offered: ['ask_user', 'load_tools'],
        tools: ['ask_user', 'mcp__logs__search', 'load_tools'],
        catalogue: ['- mcp__logs__search — search the logs'],
      },
    ],
    [
      'no MCP tool: no load_tools',
      [],
      { entries: [loadToolsResult(['mcp__logs__tail'])] },
      { offered: ['ask_user'], tools: ['ask_user'], catalogue: null },
    ],
    [
      'a server to connect: connect_server after load_tools names it, its address and note',
      [SEARCH],
      { entries: [], connectable: [TRACKER] },
      {
        offered: ['ask_user', 'load_tools', 'connect_server'],
        tools: [
          'ask_user',
          'mcp__logs__search',
          'load_tools',
          'connect_server',
        ],
        catalogue: ['- mcp__logs__search — search the logs'],
        connectLines: [
          '- tracker — https://tracker.test/mcp — Tasks of the team',
        ],
      },
    ],
  ])('%s', async (_, mcpTools, history, expected) => {
    const agent = Object.assign(await CHAT(agentRun()), {
      library: {
        listVisible: async () => [],
        skills: async () => [],
      } as unknown as BaseAgent['library'],
      ownTools: {
        connectServer: (connectable) =>
          createConnectServerTool({
            connectable,
            accounts: { connectCard: async () => undefined },
            logger: SILENT,
          }),
      } as Pick<
        BaseAgent['ownTools'],
        'connectServer'
      > as BaseAgent['ownTools'],
    });
    const declaration = await agent.offeredDeclaration(CTX, []);
    const turn = {
      declaration,
      tools: [
        sessionToolOf(stubTool('ask_user'), 'own', declaration),
        ...mcpTools,
      ],
      connectable: history.connectable ?? [],
    };

    const step = await stepToolsOf(agent, CTX, turn, {
      ...(history.prefix === undefined
        ? {}
        : { forkPrefix: { throughSeq: seq, entries: history.prefix } }),
      entries: history.entries,
      lastSeq: seq,
    });

    const loadTools = step.offered.find((tool) => tool.name === 'load_tools');
    const connect = step.offered.find((tool) => tool.name === 'connect_server');
    expect({
      offered: step.offered.map((tool) => tool.name),
      tools: step.tools.map((tool) => tool.name),
      catalogue: loadTools?.description.split('\n').slice(RULE_LINES) ?? null,
      ...(connect === undefined
        ? {}
        : { connectLines: connect.description.split('\n').slice(RULE_LINES) }),
    }).toEqual(expected);
  });
});
