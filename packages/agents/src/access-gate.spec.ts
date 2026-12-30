// design-access.md KD-5, KD-6, DC-3, DC-4, AC-22.11: an agent whose model call the gate refuses starts no
// call and fails with the verdict's reason, with no pause; the refusal is audited once, a disabled owner never.
// The model, the MCP server and the database are doubles: the database answers every query with no rows, as for
// an agent with an empty history.
import { z } from 'zod';

import type { Logger } from '@overture-os/common';
import type {
  AgentVersion,
  ModelPrice,
  ReasoningLevel,
} from '@overture-os/contracts';
import {
  CodeCallsRepository,
  ConversationsRepository,
  ConversationTasksRepository,
  Db,
  IdentityUsersRepository,
  McpAccountsRepository,
  McpServersRepository,
  MemoriesRepository,
  MessagesRepository,
  SchedulesRepository,
  SettingsRepository,
  ToolResultsRepository,
  type Database,
} from '@overture-os/db';
import {
  systemClock,
  type StepContext,
  type StepResult,
} from '@overture-os/runtime';

import type {
  AccessDeniedEntry,
  AccessGate,
  AuditRecord,
  ModelVerdict,
} from './access-gate';
import { ChatAgent } from './agent/chat-agent';
import { PromptBlocks } from './agent/prompt-blocks';
import { historyFacts } from './agent/rules/compaction-rules';
import { readStepRequest } from './agent/step/step-request';
import { ModelClient } from './model/model-client';
import { CallRecords } from './session/call-records';
import { History } from './session/history';
import {
  Sessions,
  type AgentTaskInput,
  type Session,
} from './session/sessions';
import type { RunStart } from './start/run-definition';
import {
  createAccessGateDouble,
  createLibraryDouble,
  createProviderRegistryDouble,
  createScriptedModel,
} from './testing';
import { BackgroundRuns } from './tools/run-code/background-runs';
import type { AgentTool } from './tools/tool';
import { McpCalls } from './tools/tool-execution';
import { ToolRegistry } from './tools/tool-registry';
import { ToolRunner } from './tools/tool-runner';

const OWNER = 'user-1';
const AGENT = 'agent-1';
const MODEL = 'anthropic/claude-haiku-5-5';

const PRICE: ModelPrice = {
  prices: {
    inputUsdPerMTok: 1,
    outputUsdPerMTok: 5,
    cacheWriteUsdPerMTok: 1.25,
    cacheReadUsdPerMTok: 0.1,
  },
  longContext: null,
};

function loggerDouble(): Logger {
  const logger: Logger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    child: () => logger,
  };
  return logger;
}

/** A database whose every query resolves to no rows. */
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

/** The runtime tool the agent's version names. */
const LOOKUP = 'list_agents';

const VERSION: AgentVersion = {
  id: '00000000-0000-4000-8000-000000000003',
  agentId: '00000000-0000-4000-8000-000000000001',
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
    tools: [LOOKUP],
    skills: [],
  },
};

const INPUT: AgentTaskInput = {};

const RUN: RunStart = {
  version: VERSION,
  name: 'helper',
  subagent: null,
  model: MODEL,
};

const SESSION: Session = {
  taskId: AGENT,
  parentId: null,
  ownerId: OWNER,
  versionId: VERSION.id,
  name: RUN.name,
  origin: {
    recordId: VERSION.agentId,
    kind: 'agent',
    version: 1,
    name: 'helper',
    author: { id: '00000000-0000-4000-8000-000000000002', name: 'Anna' },
    builtinKey: null,
    subagent: null,
  },
  firstRun: true,
  description: 'Look up',
  model: MODEL,
  reasoning: 'off',
  nextChoice: null,
  startCallId: null,
  forkedThroughSeq: null,
  turns: 0,
  interrupted: false,
  closed: false,
  lastInputTokens: 50_000,
  overflowed: false,
  cli: null,
  createdAt: new Date(0),
};

function stepContext(logger: Logger): StepContext {
  return {
    taskId: AGENT,
    rootId: AGENT,
    parentId: null,
    ownerId: OWNER,
    depth: 0,
    type: 'chat',
    input: INPUT,
    stepNo: 3,
    resumedAfterLoss: false,
    messages: [],
    signal: new AbortController().signal,
    deadline: Number.MAX_SAFE_INTEGER,
    yieldSlot: () => {},
    leaveInQueue: () => {},
    logger,
    guard: async () => {
      throw new Error('a refused call writes nothing outside the commit');
    },
    // The model step writes its debt before the call (runtime-fixes KD-1): here into the empty database.
    guardWithDelivery: async (work) => ({
      outcome: 'committed',
      value: await work(),
    }),
  };
}

/** The gate's answer in a row: a refusal of the model, or a disabled owner. */
type Refusal = Extract<ModelVerdict, { readonly kind: 'refused' }>;

/** Every step of an agent over the gate double that answers `refusal`, with counting doubles. */
function refusedAgent(refusal: Refusal) {
  return agentOver(
    createAccessGateDouble({
      prices: { [MODEL]: PRICE },
      ...(refusal.reason === 'owner_disabled'
        ? { refusedOwners: [OWNER] }
        : { refusedModels: { [MODEL]: refusal } }),
    }),
    SESSION,
  );
}

/** Every step of an agent of `session` over the gate `access`, with counting doubles. */
async function agentOver(access: AccessGate, session: Session) {
  const logger = loggerDouble();
  const db = new Db(emptyDatabase());
  const model = createScriptedModel();
  model.script({ agent: RUN.name }, [], {
    thereafter: { text: 'answer' },
  });
  const audits: AuditRecord[] = [];
  let toolRuns = 0;
  const audit = async (entry: AuditRecord) => {
    audits.push(entry);
  };
  const sessionRows = new ConversationsRepository(db);
  const messageRows = new MessagesRepository(db);
  const history = new History(messageRows);
  const toolResultRows = new ToolResultsRepository(db);
  const stores = {
    history,
    callRecords: new CallRecords(
      history,
      new CodeCallsRepository(db),
      toolResultRows,
      new BackgroundRuns(),
      { after: async (text) => text },
      audit,
      (text) => text,
    ),
    promptBlocks: new PromptBlocks(
      // The step reads both instructions before the gate answers (agent-guidance KD-4): here empty ones.
      {
        read: async () => ({ value: { text: '' } }),
      } as unknown as SettingsRepository,
      {
        instructions: async () => '',
        turnProfile: async () => ({ name: '', timeZone: null }),
      } as unknown as IdentityUsersRepository,
      // The chat has no memory: its block reads neither.
      new MemoriesRepository(db),
      new SchedulesRepository(db),
      new ConversationTasksRepository(db),
      systemClock,
      { assistantNames: { en: 'Assistant', ru: 'Assistant' } },
    ),
  };

  const registry = new ToolRegistry(
    new McpServersRepository(db),
    new McpAccountsRepository(db),
    access,
  );
  const unread = { holdChangeOf: async () => false };
  const mcpCalls = new McpCalls(
    {
      callTool: async () => {
        toolRuns += 1;
        return { kind: 'failure', reason: 'connection_lost' } as const;
      },
    },
    { credentialsFor: async () => ({ kind: 'server_gone' }) as const },
    { mcpCallTimeoutMs: 1000 },
    {
      read: async () => ({
        key: 'tool_result_settings',
        value: {
          storeFromChars: 50_000,
          previewChars: 2_000,
          readMaxTokens: 25_000,
        },
        updatedAt: null,
      }),
    },
    (text) => text,
    {
      answer: async () => {
        throw new Error('no server asks for data here');
      },
    },
    {
      request: async () => {
        throw new Error('no call asks for a sign-in here');
      },
    },
    unread,
  );
  const runner = new ToolRunner(stores.callRecords, mcpCalls, unread);
  const modelClient = new ModelClient(
    model.turnClient,
    { record: async () => ({ callId: 'model-call-1', costUsd: 0 }) },
    logger,
    access,
    createProviderRegistryDouble({ anthropic: 'ready' }),
    audit,
    systemClock,
    { bytesOf: async () => undefined },
    () => {},
  );
  const notCalled = async (): Promise<never> => {
    throw new Error('not called by these specs');
  };
  // `run_code` and the scripts a step may offer: a name, a description and a schema are all the model call reads.
  const notTool = {
    name: 'run_code',
    description: 'Run code.',
    argsSchema: z.object({}),
  } as unknown as AgentTool;
  // The specs run a conversation's root: the chat, which delegates no call and has no memory.
  const ctx = stepContext(logger);
  const agent = Object.assign(new ChatAgent(), {
    ...stores,
    // The start reads the session and its version.
    sessions: Object.assign(new Sessions(sessionRows, systemClock, access), {
      get: async () => session,
    }),
    conversationRows: sessionRows,
    messageRows,
    // The specs hand the steps an empty turn: no group is read.
    runtimeTools: { tools: [], maxDepth: 3 },
    startTrainer: { tools: [] },
    ownTools: {
      named: [],
      reading: [],
      files: [],
      codeRun: { runCodeTool: notTool, scriptTool: () => notTool },
    },
    registry,
    runner,
    audit,
    modelClient,
    files: { listOfAgent: async () => [] },
    tasks: { get: notCalled, listTree: async () => [] },
    inbox: { listPending: async () => [] },
    signals: { notify: async () => undefined },
    news: {
      answered: async () => undefined,
      needsDecision: async () => undefined,
    },
    // The step asks the same gate for its verdict on the session's model.
    accessGate: access,
    config: { maxDepth: 3 },
    library: { ...createLibraryDouble(), version: async () => RUN.version },
    logger,
    // The model and compaction steps read what `step` chose its work by, the gate's verdict with it; the spec calls
    // the steps directly.
    stepCompaction: {
      verdict: await access.model(OWNER, MODEL, OWNER),
      window: null,
      threshold: 1000,
      outputRoom: 100,
      estimate: 0,
      facts: historyFacts([]),
      manual: false,
    },
  } as object);
  await agent.start(ctx);
  return {
    ctx,
    agent,
    /** The turn the steps get: no tools. */
    turn: { tools: [], connectable: [] },
    audits,
    /** Model calls and tool runs that started. */
    started: () => model.calls.length + toolRuns,
    /** The model calls that started. */
    calls: model.calls,
  };
}

type RefusedAgent = Awaited<ReturnType<typeof refusedAgent>>;

const QUOTA: Refusal = {
  kind: 'refused',
  reason: 'quota_exhausted',
  spentUsd: 20,
  quotaUsd: 20,
  month: '2026-11',
};

function deniedModel(reason: string): AccessDeniedEntry {
  return {
    kind: 'access_denied',
    actor: OWNER,
    objectType: 'model',
    objectId: MODEL,
    outcome: 'rejected',
    reason,
  };
}

/** The history of a session with no entry yet. */
const NO_HISTORY = { entries: [], lastSeq: 0, requestStart: null };

const requestOf = ({ agent, ctx, turn }: RefusedAgent) =>
  readStepRequest(agent, ctx, NO_HISTORY, turn);

const modelStep = async (refused: RefusedAgent) =>
  refused.agent.modelStep(
    refused.ctx,
    SESSION,
    NO_HISTORY,
    await requestOf(refused),
  );

describe("an agent whose model call is refused by the gate ends `failed` with the verdict's reason; the audit hook runs once, never for `owner_disabled`", () => {
  it.each<
    [
      string,
      Refusal,
      (agent: RefusedAgent) => Promise<StepResult>,
      readonly AccessDeniedEntry[],
    ]
  >([
    [
      'the model step of a disabled owner',
      { kind: 'refused', reason: 'owner_disabled' },
      modelStep,
      [],
    ],
    [
      'the model step on a spent quota',
      QUOTA,
      modelStep,
      [deniedModel('quota_exhausted')],
    ],
    [
      'the compaction step on a spent quota',
      QUOTA,
      async (refused) =>
        refused.agent.compactionStep(
          refused.ctx,
          SESSION,
          NO_HISTORY,
          await requestOf(refused),
        ),
      [deniedModel('quota_exhausted')],
    ],
  ])('%s', async (_, refusal, act, audits) => {
    const agent = await refusedAgent(refusal);

    const result = await act(agent);

    expect(
      result.outcome === 'fail'
        ? { outcome: result.outcome, reason: result.reason }
        : result,
    ).toEqual({
      outcome: 'fail',
      reason: refusal.reason,
    });
    expect(agent.started()).toBe(0);
    expect(agent.audits).toEqual(audits);
  });
});

// turn-context KD-2, KD-3, AC-02.6: the step that delivers the user's message runs on the saved choice and sends its
// level; a model without the catalogue's reasoning mark is called without reasoning, whatever the level.
describe('the model call goes at the level of the turn, only on a model the catalogue marks as reasoning', () => {
  const delivered = (ctx: StepContext): StepContext => ({
    ...ctx,
    messages: [
      {
        messageId: 'm1',
        seq: 1,
        kind: 'user_message',
        payload: {
          text: 'what changed?',
          tools: [],
          files: [],
          mentions: [],
          context: null,
          installationId: null,
        },
        revive: false,
        createdAt: new Date(0),
      },
    ],
  });
  it.each<[string, Session, readonly string[], boolean, ReasoningLevel]>([
    [
      'the turn starts on a saved level above the conversation level',
      {
        ...SESSION,
        reasoning: 'off',
        nextChoice: { model: MODEL, reasoning: 'high' },
      },
      [MODEL],
      true,
      'high',
    ],
    [
      'a step within the turn keeps the conversation level',
      {
        ...SESSION,
        reasoning: 'medium',
        nextChoice: { model: MODEL, reasoning: 'high' },
      },
      [MODEL],
      false,
      'medium',
    ],
    [
      'a model without the mark goes without reasoning',
      { ...SESSION, reasoning: 'high' },
      [],
      false,
      'off',
    ],
  ])('%s', async (_, session, reasoningModels, startsTurn, sent) => {
    const agent = await agentOver(
      createAccessGateDouble({ prices: { [MODEL]: PRICE }, reasoningModels }),
      session,
    );

    await agent.agent.step(startsTurn ? delivered(agent.ctx) : agent.ctx);

    expect(agent.calls.map((call) => call.reasoning)).toEqual([sent]);
  });
});

// Red if the step returns: a shutdown commits what a step returns and marks its messages delivered, and this one wrote none.
it('a compaction cut off by a shutdown gives the step up', async () => {
  const access = createAccessGateDouble({ prices: { [MODEL]: PRICE } });
  const agent = await agentOver(access, SESSION);
  const request = await requestOf(agent);

  await expect(
    agent.agent.compactionStep(
      { ...agent.ctx, signal: AbortSignal.abort('shutdown') },
      SESSION,
      NO_HISTORY,
      request,
    ),
  ).rejects.toBe('shutdown');
});
