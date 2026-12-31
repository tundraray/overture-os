import { Test } from '@nestjs/testing';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { beforeEach } from 'vitest';
import { z } from 'zod';

import {
  AgentsProviders,
  ControlOperations,
  McpAccounts,
  McpRegistry,
  parseAgentsConfig,
  StartOperations,
  ToolRegistry,
  ViewOperations,
  type AgentConfirmation,
  type AgentHistoryEntry,
  type AgentView,
  type EmbeddingVerdict,
  type InCommitAgentTool,
  type TextDelta,
} from '@overture-os/agents';
import {
  createAccessGateDouble,
  createLibraryDouble,
  createScriptedEmbeddings,
  registerFixtureServers,
  removeServer,
  toolCallRowsOf,
  type AccessGateDoubleOptions,
  type LibraryDouble,
  type LibraryDoubleRecord,
  type ScriptedEmbeddings,
  type ScriptedModel,
  type ScriptedToolCall,
} from '@overture-os/agents/testing';
import type { CodeRunner } from '@overture-os/code-runner';
import { createLogger } from '@overture-os/common';
import { memorySink, type LogRecord } from '@overture-os/common/testing';
import {
  BuiltinKeySchema,
  CHAT_BUILTIN_KEY,
  TaskStatusSchema,
  type AgentContent,
  type DeepAgentContent,
  type ModelPrice,
} from '@overture-os/contracts';
import {
  codeCalls,
  ConversationsRepository,
  conversationTasks,
  modelProviders,
  runtimeInbox,
  runtimeModelCalls,
  runtimeTasks,
} from '@overture-os/db';
import {
  DATABASE,
  databaseUrl,
  newUser,
  waitFor,
  type Database,
} from '@overture-os/db/testing';
import {
  createFixtureFiles,
  startFixtureProcess,
  type FixtureFiles,
  type FixtureProcess,
  type FixtureSource,
} from '@overture-os/mcp-fixture';
import {
  parseRuntimeConfig,
  TaskControl,
  TokenLedger,
  type RuntimeConfig,
  type Task,
} from '@overture-os/runtime';
import { runtimeModules, RuntimeWorkers } from '@overture-os/runtime/testing';

import type { AgentTurnMessage } from '../../src/model/mastra-turn';
import { Sessions } from '../../src/session/sessions';
import type { AuditRecord } from '../../src/shared/access-gate';
import {
  AGENT_TURN_CLIENT,
  CODE_RUNNER,
  EMBEDDING_CLIENT,
} from '../../src/shared/tokens';
import {
  resolveStart,
  type StartDeps,
  type StartResolution,
} from '../../src/start/resolve-start';
import {
  startChild,
  type StartChildDeps,
} from '../../src/tools/agents/start-child';

import { runName } from './mcp-servers';
import { agentsModule } from './runtimeContext';

export { toolCallRowsOf } from '@overture-os/agents/testing';

/**
 * Test assembly of the agents part: the package's own `RuntimeModule` and
 * `AgentsModule` over their own pool, without `apps/api`. Postgres, the runtime and every agents component
 * are real; the model is the scripted double under `ModelClient` (plan Notes 9), the library of agents and
 * deep agents is the `createLibraryDouble` of the test (a root starts from its `chat` record, a child from
 * the record its parent names) and MCP is the fixture
 * process over HTTP, registered in the registry under the run's names (`mcp-servers.ts`). A second
 * instance ("the restarted server") is a second harness over the same database, the same fixture files
 * and the same library double: it starts its own fixture process and points the run's registry rows at
 * it; both processes write the same call log. The model provider is the row {@link HARNESS_PROVIDER} in the
 * database, which the open harnesses of a test file keep and the last one deletes.
 */

/**
 * The model provider of every harness: an `openai_compatible`
 * row without a key, so it is `ready`. Never `anthropic`: the tests run on the developer's database, whose
 * `anthropic` row may hold a real key.
 */
const HARNESS_PROVIDER = 'agents-harness';

/** The default chat model of the access gate double and the model of a test record: input 1, output 5 USD per million tokens. */
export const TEST_MODEL_DEFAULT = `${HARNESS_PROVIDER}/test-default`;
/** A second priced model a launch may name: input 3, output 15 USD per million tokens. */
export const TEST_MODEL_CHOSEN = `${HARNESS_PROVIDER}/test-chosen`;

/** The model catalogue of every harness: both models, rates exact in binary. */
const TEST_MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  [TEST_MODEL_DEFAULT]: {
    prices: {
      inputUsdPerMTok: 1,
      outputUsdPerMTok: 5,
      cacheWriteUsdPerMTok: 1.25,
      cacheReadUsdPerMTok: 0.125,
    },
    longContext: null,
  },
  [TEST_MODEL_CHOSEN]: {
    prices: {
      inputUsdPerMTok: 3,
      outputUsdPerMTok: 15,
      cacheWriteUsdPerMTok: 3.75,
      cacheReadUsdPerMTok: 0.375,
    },
    longContext: null,
  },
};

/** What the access gate double answers for embeddings until a test chooses a model: none is chosen. */
const NO_EMBEDDING_MODEL: EmbeddingVerdict = {
  kind: 'refused',
  reason: 'model_not_configured',
};

/** The fixture sources a harness registers unless told otherwise. */
const DEFAULT_SOURCES: readonly FixtureSource[] = ['logs', 'backoffice'];
const ALL_SOURCES: readonly FixtureSource[] = ['logs', 'backoffice', 'tracker'];

/**
 * Runtime settings of a zombie instance — the process that "died" with a step in flight: one slot, which
 * the held step keeps, and a sweeper that never passes again within a test. The start of a second harness
 * ("the restarted server") requeues its step as a lost one.
 */
export const ZOMBIE_RUNTIME: Partial<RuntimeConfig> = {
  concurrency: 1,
  reaperMs: 600_000,
};

/** What the model reads for a call whose answer was lost, written out independently of the code. */
export const LOST_ANSWER =
  'The run stopped while this call was in flight, so its answer was lost. Nobody rejected the call. ' +
  'The action may have been carried out. Do not repeat it before checking whether it was.';

/** The largest page of `history`. */
const HISTORY_PAGE = 500;

/**
 * The author of every test record: a real user of no test, made once per test file — the library double
 * writes its records' rows with their owners, so the owner's foreign key
 * must hold.
 */
export const TEST_AUTHOR_ID = await newUser();

/** An agent record of the library double. */
export type TestRecord = Extract<LibraryDoubleRecord, { kind: 'agent' }>;

/** What a test record may set: the agent's content and the record's id, description, owner and audience. */
export type TestRecordOverrides = Partial<AgentContent> &
  Partial<
    Pick<
      LibraryDoubleRecord,
      'id' | 'description' | 'ownerId' | 'everyone' | 'viewers' | 'offerInChat'
    >
  >;

/**
 * A test agent record: by {@link TEST_AUTHOR_ID}, seen by every user and offered in the main chat
 * (so a root may start it), with no tools, no servers, no agents, 20 turns and the default model,
 * unless overridden.
 */
export function testRecord(
  name: string,
  overrides: TestRecordOverrides = {},
): TestRecord {
  const {
    id,
    description = `Test agent ${name}`,
    ownerId = TEST_AUTHOR_ID,
    everyone = true,
    viewers,
    offerInChat = true,
    ...content
  } = overrides;

  return {
    kind: 'agent',
    name,
    description,
    ownerId,
    everyone,
    offerInChat,
    ...(id === undefined ? {} : { id }),
    ...(viewers === undefined ? {} : { viewers }),
    content: {
      executor: 'model',
      prompt: 'You are a test agent.',
      servers: [],
      model: TEST_MODEL_DEFAULT,
      maxTurns: 20,
      agents: [],
      tools: [],
      skills: [],
      ...content,
    },
  };
}

/** A deep agent record of the library double. */
export type TestDeepAgentRecord = Extract<
  LibraryDoubleRecord,
  { kind: 'deep_agent' }
>;
export type TestSubagent = DeepAgentContent['subagents'][number];

/** What a test deep agent record may set besides its content: its id, description, owner and audience. */
export type TestDeepAgentOverrides = Partial<
  Pick<
    TestDeepAgentRecord,
    | 'id'
    | 'description'
    | 'ownerId'
    | 'ownerName'
    | 'everyone'
    | 'viewers'
    | 'offerInChat'
  >
>;

/**
 * A subagent of a test deep agent: a description line and a prompt by its name, no servers, 2 turns, one
 * run and the default model, unless overridden.
 */
export function testSubagent(
  name: string,
  overrides: Partial<TestSubagent> = {},
): TestSubagent {
  return {
    name,
    description: `The ${name} of the team`,
    prompt: `You are the test subagent ${name}.`,
    servers: [],
    model: TEST_MODEL_DEFAULT,
    maxTurns: 2,
    maxRuns: 1,
    ...overrides,
  };
}

/**
 * A test deep agent record: by {@link TEST_AUTHOR_ID}, seen by every user and offered in the main chat
 * (so a root may start it), unless overridden.
 */
export function testDeepAgent(
  name: string,
  content: Omit<DeepAgentContent, 'skills' | 'procedures'> &
    Partial<Pick<DeepAgentContent, 'skills' | 'procedures'>>,
  overrides: TestDeepAgentOverrides = {},
): TestDeepAgentRecord {
  return {
    kind: 'deep_agent',
    name,
    ownerId: TEST_AUTHOR_ID,
    everyone: true,
    offerInChat: true,
    ...overrides,
    content: { skills: [], procedures: [], ...content },
  };
}

/**
 * Makes `record` the root of the next `sessions.start`: the double's `chat` record (a system record every
 * user sees) gets its name and content — added on the first call, a new version after it. A run
 * already started keeps its version.
 */
export async function setRootRecord(
  library: LibraryDouble,
  record: TestRecord,
): Promise<void> {
  const body = { kind: 'agent' as const, content: record.content };

  const chat = (await library.listVisible(TEST_AUTHOR_ID)).find(
    (header) => header.builtinKey === CHAT_BUILTIN_KEY,
  );

  if (chat === undefined) {
    library.add({
      ...body,
      name: record.name,
      ownerId: null,
      everyone: true,
      builtinKey: CHAT_BUILTIN_KEY,
    });

    return;
  }

  library.edit(chat.id, { name: record.name, body });
}

/**
 * The default agents a temporary start runs on: `agent` and
 * `deep_agent`, system records every user sees, without a model of their own (the chain gives the
 * parent's). Added once per double; the root's `chat` is {@link setRootRecord}'s.
 */
async function addDefaultAgents(library: LibraryDouble): Promise<void> {
  const present = new Set(
    (await library.listVisible(TEST_AUTHOR_ID)).map(
      (header) => header.builtinKey,
    ),
  );

  const system = { ownerId: null, everyone: true, offerInChat: true } as const;
  if (!present.has(BuiltinKeySchema.enum.agent)) {
    library.add({
      ...testRecord('general-purpose', { model: null }),
      ...system,
      builtinKey: BuiltinKeySchema.enum.agent,
    });
  }
  if (!present.has(BuiltinKeySchema.enum.deep_agent)) {
    library.add({
      ...system,
      kind: 'deep_agent',
      name: 'Deep agent',
      builtinKey: BuiltinKeySchema.enum.deep_agent,
      content: {
        prompt: 'You are the default test deep agent.',
        model: null,
        maxTurns: 20,
        servers: [],
        subagents: [testSubagent('researcher', { model: null })],
        finalSubagent: null,
        listDelegation: true,
        selfLearning: false,
        scripts: [],
        procedures: [],
        skills: [],
      },
    });
  }
}

/** A deep agent's `task` call of a scripted answer (the `task` tool contract). */
export function taskCall(args: {
  readonly subagentType: string;
  readonly description?: string;
  readonly instruction?: string;
  readonly items?: readonly string[];
  readonly answerFields?: readonly {
    readonly name: string;
    readonly description: string;
  }[];
  readonly taskId?: number;
}): ScriptedToolCall {
  return { tool: 'task', args };
}

/** The tool {@link AgentsHarnessSettings.deepAgentStarter} registers. */
export const START_TEST_DEEP_AGENT = 'start_test_deep_agent';

const StartTestDeepAgentArgsSchema = z.object({
  deepAgent: z.string(),
  prompt: z.string(),
  description: z.string(),
});

/**
 * The test's stand-in for `start_deep_agent`, without the brief card: at the root it starts the deep agent
 * record by id as the root's child, on the version and model `resolveStart` gives the root's owner, and returns a
 * refusal as `start_agent` does. Only the brief tests go through the real `start_deep_agent`.
 */
function startTestDeepAgentTool(
  startDeps: StartDeps,
  childDeps: StartChildDeps,
): InCommitAgentTool<
  z.infer<typeof StartTestDeepAgentArgsSchema>,
  StartResolution
> {
  return {
    name: START_TEST_DEEP_AGENT,
    description: 'Start a deep agent record by its id.',
    argsSchema: StartTestDeepAgentArgsSchema,
    mode: 'in_commit',
    rootOnly: true,
    prepare: ({ args, caller }) =>
      resolveStart(
        {
          ownerId: caller.ownerId,
          source: {
            kind: 'record',
            recordId: args.deepAgent,
            expected: 'deep_agent',
          },
          callerModel: caller.run.model,
        },
        startDeps,
      ),
    async execute({ callId, args, caller, effects, prepared }) {
      if (prepared.kind === 'refused') {
        return {
          kind: 'refused',
          reason: prepared.reason,
          refusalDetail:
            prepared.model === null ? null : { model: prepared.model },
        };
      }

      const agentId = await startChild(
        childDeps,
        { effects, caller, callId },
        {
          run: prepared.run,
          prompt: args.prompt,
          description: args.description,
        },
      );

      return {
        kind: 'done',
        outcome: 'success',
        text: `Deep agent started, agentId ${agentId}`,
        childAgentId: agentId,
      };
    },
  };
}

/**
 * The client under `ModelClient`: the scripted double's, or with `turnClient: 'real'` the real
 * `createMastraTurnClient()`, whose requests go to the address of the model's provider row.
 */
type HarnessTurnClient =
  | { readonly model: ScriptedModel; readonly turnClient?: never }
  | { readonly turnClient: 'real'; readonly model?: never };

export type AgentsHarnessOptions = HarnessTurnClient & AgentsHarnessSettings;

interface AgentsHarnessSettings {
  /** Server rights of the test: user id (or `*`) → server names of the run (`mcp-servers.ts`); the access gate double. */
  readonly access: Readonly<Record<string, readonly string[]>>;
  /** The library every start asks; shared with a second instance; a fresh double by default. */
  readonly library?: LibraryDouble;
  /** Made the library's `chat` record ({@link setRootRecord}) before `start()`: what `sessions.start` runs. */
  readonly root?: TestRecord;
  /** Registers {@link START_TEST_DEEP_AGENT} before `start()`: a root may start a deep agent record. */
  readonly deepAgentStarter?: boolean;
  /** Shared with a second instance; a fresh directory by default. */
  readonly fixture?: FixtureFiles;
  /** `AGENT_*` / `MCP_*` / `CODE_RUN_*` variables over the harness defaults. */
  readonly variables?: Readonly<Record<string, string>>;
  /**
   * Sources whose run servers the harness registers at its fixture process's shared-token paths;
   * `logs` and `backoffice` by default. `[]` registers nothing and deletes the run's servers an earlier
   * harness of the file left (a test that registers its own).
   */
  readonly mcpServers?: readonly FixtureSource[];
  /** Owners the access gate double answers `owner_disabled` for; every owner is active by default. */
  readonly refusedOwners?: readonly string[];
  /** `{ <owner id>: { <model>: <refusal> } }` of the access gate double; read on every question, so a test may withdraw a model mid-run. */
  readonly ownerModelRefusals?: AccessGateDoubleOptions['ownerModelRefusals'];
  /** The code executor; the real one (`createCodeRunner`) by default. */
  readonly codeRunner?: CodeRunner;
  /** Runtime settings over the harness defaults (workers on, 6 slots, short polls). */
  readonly runtimeConfig?: Partial<RuntimeConfig>;
  /**
   * `{ <model>: <limits> }`: catalogue context windows and answer limits of the access gate double. No model has
   * either by default.
   */
  readonly contextLimits?: AccessGateDoubleOptions['contextLimits'];
  /** Catalogue prices of the test's own models, next to the harness's two; the access gate double answers them. */
  readonly prices?: Readonly<Record<string, ModelPrice>>;
  /** Gets every text part of an agent's answer (the `ON_TEXT_DELTA` port); nobody by default. */
  readonly onTextDelta?: (delta: TextDelta) => void;
  /** The embeddings double under the service; shared with a second instance; a fresh one by default. */
  readonly embeddings?: ScriptedEmbeddings;
}

/** The runtime of a harness: its task operations, the ledger and the workers. */
export interface HarnessRuntime {
  readonly tasks: TaskControl;
  readonly ledger: TokenLedger;
  /** Starts the workers (`RuntimeWorkers.start`). */
  start(): void;
  /** Stops the workers (`RuntimeWorkers.stop`). */
  stop(): Promise<void>;
}

/** The services of the agents package the tests reach besides the operations. */
export interface HarnessAgents {
  readonly mcp: McpRegistry;
  readonly mcpAccounts: McpAccounts;
  readonly providers: AgentsProviders;
}

type FromWeb<Request extends { readonly installationId: string | null }> = Omit<
  Request,
  'installationId'
> &
  Partial<Pick<Request, 'installationId'>>;

/** The agent operations the tests call, over the four operation services. */
export type HarnessSessions = Pick<StartOperations, 'restart'> &
  Pick<ControlOperations, 'interrupt' | 'stop' | 'compact'> &
  Pick<ViewOperations, 'get' | 'list' | 'history' | 'taskList' | 'run'> & {
    /** The tests write from the web unless a request names a computer. */
    readonly start: (
      request: FromWeb<Parameters<StartOperations['start']>[0]>,
    ) => ReturnType<StartOperations['start']>;
    readonly send: (
      request: FromWeb<Parameters<ControlOperations['send']>[0]>,
    ) => ReturnType<ControlOperations['send']>;
    readonly resolveConfirmation: (
      request: FromWeb<Parameters<ControlOperations['resolveConfirmation']>[0]>,
    ) => ReturnType<ControlOperations['resolveConfirmation']>;
    readonly confirmations: (
      rootId: string,
      ownerId: string,
    ) => Promise<AgentConfirmation[]>;
    readonly roots: (request: {
      readonly ownerId: string;
    }) => Promise<{ readonly rootId: string }[]>;
  };

export interface AgentsHarness {
  readonly runtime: HarnessRuntime;
  readonly agents: HarnessAgents;
  readonly sessions: HarnessSessions;
  /** The library double every start of this instance asks. */
  readonly library: LibraryDouble;
  /** The Drizzle client of the harness's pool; the tests only read through it. */
  readonly db: Database;
  readonly fixture: FixtureFiles;
  /** The harness's fixture process, writing into {@link fixture}. */
  readonly fixtureProcess: FixtureProcess;
  /** Every record runtime and agents logged, in order. */
  readonly logs: readonly LogRecord[];
  /** Every record the agents gave their audit port, in order (the API hook writes each as is). */
  readonly auditEntries: readonly AuditRecord[];
  /** The embeddings double the agents got: its calls, `vectorOf`, `failure`. */
  readonly embeddings: ScriptedEmbeddings;
  /**
   * What the access gate double answers for embeddings, read on every question: {@link NO_EMBEDDING_MODEL}
   * until the test sets another verdict.
   */
  embeddingVerdict: EmbeddingVerdict;
  /**
   * Stops the workers, deletes the provider row when this is the file's last open harness, closes
   * the pool, then the fixture process — each also when the one before fails.
   */
  close(): Promise<void>;
}

/** Open harnesses of this test file (files run one at a time): the provider row lives while one of them does. */
let openHarnesses = 0;

/**
 * The first open harness of the file sets the row {@link HARNESS_PROVIDER} to `openai_compatible`, the kind's
 * address, no key, enabled, replacing a row an earlier run left or changed. A later harness of the file (a second
 * instance) finds it and leaves it as the test made it.
 */
async function openHarnessProvider(db: Database): Promise<void> {
  openHarnesses += 1;
  if (openHarnesses > 1) return;

  const row = {
    kind: 'openai_compatible',
    baseUrl: null,
    apiKey: null,
    enabled: true,
  } as const;

  await db
    .insert(modelProviders)
    .values({ name: HARNESS_PROVIDER, ...row })
    .onConflictDoUpdate({
      target: modelProviders.name,
      set: { ...row, updatedAt: sql`now()` },
    });
}

/** The last harness of the file to close deletes the row: the developer's database keeps only its own providers. */
async function closeHarnessProvider(db: Database): Promise<void> {
  openHarnesses -= 1;
  if (openHarnesses > 0) return;

  await db
    .delete(modelProviders)
    .where(eq(modelProviders.name, HARNESS_PROVIDER));
}

/**
 * Whether the next harness is the first of its test. The workers of any instance claim every queued task in the
 * database and requeue every lost running one, so a task an earlier test (of this file or of a file before it) left
 * queued or running would run on this test's scripted model and take the answers its own tasks wait for.
 */
let firstOfTest = true;

beforeEach(() => {
  firstOfTest = true;
});

/**
 * Deletes the tree of every task left `queued` or `running` (`TaskControl.deleteTree`): a deleted tree is never
 * claimed again. A second instance of the same test does not call this: it takes over its first instance's work.
 */
async function endEarlierWork(db: Database, tasks: TaskControl): Promise<void> {
  const liveRootIds = db
    .select({ rootId: runtimeTasks.rootId })
    .from(runtimeTasks)
    .where(
      and(
        inArray(runtimeTasks.status, [
          TaskStatusSchema.enum.queued,
          TaskStatusSchema.enum.running,
        ]),
        isNull(runtimeTasks.deletedAt),
      ),
    );

  const roots = await db
    .select({ rootId: runtimeTasks.taskId, ownerId: runtimeTasks.ownerId })
    .from(runtimeTasks)
    .where(inArray(runtimeTasks.taskId, liveRootIds));

  for (const { rootId, ownerId } of roots) {
    if (ownerId === null) {
      throw new Error(`Task tree ${rootId} has no owner to delete it as`);
    }

    await tasks.deleteTree(rootId, ownerId);
  }
}

/**
 * Builds runtime + agents against the test database and starts them: the scripted model (or the real turn
 * client), the scripted embeddings and the access gate double whose default chat model is {@link TEST_MODEL_DEFAULT}.
 */
export async function createAgentsHarness(
  options: AgentsHarnessOptions,
): Promise<AgentsHarness> {
  const fixture = options.fixture ?? createFixtureFiles('agents-e2e');

  const runtimeConfig: RuntimeConfig = {
    ...parseRuntimeConfig({}),
    workers: true,
    concurrency: 6,
    pollMs: 50,
    reaperMs: 200,
    shutdownGraceMs: 1000,
    dbPoolMax: 8,
    ...options.runtimeConfig,
  };

  const agentsConfig = {
    ...parseAgentsConfig({
      MCP_CALL_TIMEOUT_MS: '90000',
      NODE_ENV: 'test',
      ...options.variables,
    }),
    assistantNames: { en: 'Assistant', ru: 'Assistant' },
  };

  const sink = memorySink();
  const auditEntries: AuditRecord[] = [];

  const logger = createLogger({
    sinks: [sink],
    minLevel: 'debug',
  });

  const library = options.library ?? createLibraryDouble();
  const embeddings = options.embeddings ?? createScriptedEmbeddings();
  let embeddingVerdict = NO_EMBEDDING_MODEL;
  const fixtureProcess = await startFixtureProcess(fixture);

  const access = createAccessGateDouble({
    servers: options.access,
    prices: { ...TEST_MODEL_PRICES, ...options.prices },
    defaultChatModel: TEST_MODEL_DEFAULT,
    embedding: () => embeddingVerdict,
    ...(options.refusedOwners === undefined
      ? {}
      : { refusedOwners: options.refusedOwners }),
    ...(options.ownerModelRefusals === undefined
      ? {}
      : { ownerModelRefusals: options.ownerModelRefusals }),
    ...(options.contextLimits === undefined
      ? {}
      : { contextLimits: options.contextLimits }),
  });

  let builder = Test.createTestingModule({
    imports: [
      ...runtimeModules(logger, databaseUrl(), runtimeConfig),
      agentsModule(agentsConfig, {
        access,
        audit: async (entry) => {
          auditEntries.push(entry);
        },
        library,
        onTextDelta: options.onTextDelta ?? (() => {}),
      }),
    ],
  })
    .overrideProvider(EMBEDDING_CLIENT)
    .useValue(embeddings.client);

  // The real turn client is the package's default.
  if (options.turnClient !== 'real') {
    builder = builder
      .overrideProvider(AGENT_TURN_CLIENT)
      .useValue(options.model.turnClient);
  }
  if (options.codeRunner !== undefined) {
    builder = builder
      .overrideProvider(CODE_RUNNER)
      .useValue(options.codeRunner);
  }

  const app = await builder.compile();
  const db = app.get<Database>(DATABASE);
  // The double writes the rows of the versions it gives out through this harness's pool while it is open.
  const releaseDatabase = library.useDatabase(db);
  await addDefaultAgents(library);
  if (options.root !== undefined) await setRootRecord(library, options.root);

  const workers = app.get(RuntimeWorkers);

  const runtime: HarnessRuntime = {
    tasks: app.get(TaskControl),
    ledger: app.get(TokenLedger),
    start: () => workers.start(),
    stop: () => workers.stop(),
  };

  const providers = app.get(AgentsProviders);

  const agents: HarnessAgents = {
    mcp: app.get(McpRegistry),
    mcpAccounts: app.get(McpAccounts),
    providers,
  };

  const starts = app.get(StartOperations);
  const control = app.get(ControlOperations);
  const views = app.get(ViewOperations);
  const conversations = app.get(ConversationsRepository);

  const sessions: HarnessSessions = {
    start: (request) => starts.start({ installationId: null, ...request }),
    restart: (request) => starts.restart(request),
    send: (request) => control.send({ installationId: null, ...request }),
    interrupt: (request) => control.interrupt(request),
    stop: (request) => control.stop(request),
    compact: (request) => control.compact(request),
    resolveConfirmation: (request) =>
      control.resolveConfirmation({ installationId: null, ...request }),
    get: (agentId, ownerId) => views.get(agentId, ownerId),
    list: (rootId, ownerId) => views.list(rootId, ownerId),
    history: (request) => views.history(request),
    confirmations: async (rootId, ownerId) =>
      (
        await views.historyTree({
          agentId: rootId,
          rootId,
          ownerId,
          installationId: null,
        })
      ).confirmations,
    taskList: (agentId, ownerId) => views.taskList(agentId, ownerId),
    run: (agentId, ownerId) => views.run(agentId, ownerId),
    roots: ({ ownerId }) => conversations.roots(ownerId),
  };

  // Before `init`: the tools library closes in `onApplicationBootstrap`.
  if (options.deepAgentStarter === true) {
    app
      .get(ToolRegistry)
      .register(
        startTestDeepAgentTool(
          { library, access, providers },
          { sessions: app.get(Sessions), maxDepth: agentsConfig.maxDepth },
        ),
      );
  }

  const close = async () => {
    try {
      await runtime.stop();
    } finally {
      try {
        await closeHarnessProvider(db);
      } finally {
        try {
          // The workers are stopped above; closing the context ends the pool of `DbModule`.
          releaseDatabase();
          await app.close();
        } finally {
          await fixtureProcess.stop();
        }
      }
    }
  };

  try {
    // First in the block: `close` below then always pairs with this open.
    await openHarnessProvider(db);

    // Before `init` starts the workers.
    if (firstOfTest) {
      firstOfTest = false;
      await endEarlierWork(db, runtime.tasks);
    }

    const sources = options.mcpServers ?? DEFAULT_SOURCES;
    if (sources.length === 0) {
      for (const source of ALL_SOURCES) {
        await removeServer(agents, runName(source));
      }
    }

    await registerFixtureServers(agents, fixtureProcess, sources, runName);
  } catch (error) {
    await close();
    throw error;
  }

  // The context's start runs the registrations of `onModuleInit`, then `onApplicationBootstrap`, which starts
  // the workers and closes the tools library.
  await app.init();

  return {
    runtime,
    agents,
    sessions,
    library,
    db,
    fixture,
    fixtureProcess,
    logs: sink.records,
    auditEntries,
    embeddings,
    get embeddingVerdict() {
      return embeddingVerdict;
    },
    set embeddingVerdict(verdict) {
      embeddingVerdict = verdict;
    },
    close,
  };
}

/** Closes every harness the test opened, also when one of them fails to close. */
export async function closeAll(
  harnesses: readonly AgentsHarness[],
): Promise<void> {
  const closed = await Promise.allSettled(
    harnesses.map((harness) => harness.close()),
  );

  const failed = closed.find(
    (outcome): outcome is PromiseRejectedResult =>
      outcome.status === 'rejected',
  );

  if (failed) throw failed.reason;
}

/** Waits until the runtime task of the agent has `status` and returns it. */
export function waitForTaskStatus(
  harness: AgentsHarness,
  agentId: string,
  ownerId: string,
  status: Task['status'],
): Promise<Task> {
  return waitFor(
    () => harness.runtime.tasks.get(agentId, ownerId),
    (task) => task.status === status,
    `agent ${agentId} to be ${status}`,
  );
}

/** Waits until the agent's view has `status` (60 s: a finished deep agent run) and returns the view. */
export function waitForStatus(
  harness: AgentsHarness,
  agentId: string,
  ownerId: string,
  status: AgentView['status'],
): Promise<AgentView> {
  return waitFor(
    () => harness.sessions.get(agentId, ownerId),
    (view) => view.status === status,
    `agent ${agentId} to be ${status}`,
    60_000,
  );
}

/** The deep agents in the root's tree: agents started from a deep agent record, not its subagents. */
export async function deepAgentsUnder(
  harness: AgentsHarness,
  rootId: string,
  ownerId: string,
): Promise<AgentView[]> {
  return (await harness.sessions.list(rootId, ownerId)).filter(
    (view) =>
      view.origin?.kind === 'deep_agent' && view.origin.subagent === null,
  );
}

/** The reports of an agent's children it received (`child_report` entries), in order. */
export async function childReportsOf(
  harness: AgentsHarness,
  agentId: string,
  ownerId: string,
) {
  return (await historyOf(harness, agentId, ownerId)).flatMap((entry) =>
    entry.kind === 'child_report' ? [entry.content] : [],
  );
}

/** The whole history of an agent through `agents.history`. */
export function historyOf(
  harness: AgentsHarness,
  agentId: string,
  ownerId: string,
): Promise<AgentHistoryEntry[]> {
  return harness.sessions.history({ agentId, ownerId, limit: HISTORY_PAGE });
}

/**
 * A history as short literal lines — `task: <text>`, `model_answer: <text> [<server>/<tool>, …]`,
 * `tool_result: <tool> <outcome>[ <reason>]`, `child_report: <description> <status>[ <reason>]`,
 * `event: <event>[ <reason>]`, `compaction: <summary>`; the tests compare them with expected literals.
 */
export function historyLines(entries: readonly AgentHistoryEntry[]): string[] {
  return entries.map((entry) => {
    switch (entry.kind) {
      case 'task':
      case 'user_message':
      case 'agent_message':
      case 'notice':
        return `${entry.kind}: ${entry.content.text}`;
      case 'model_answer': {
        const tools = entry.content.toolCalls.map((call) =>
          call.server === null ? call.tool : `${call.server}/${call.tool}`,
        );

        return `model_answer: ${entry.content.text} [${tools.join(', ')}]`;
      }
      case 'action_call':
        return `action_call: ${entry.content.call.tool}`;
      case 'tool_result': {
        const { tool, outcome, refusalReason } = entry.content;
        return `tool_result: ${tool} ${outcome}${refusalReason === null ? '' : ` ${refusalReason}`}`;
      }
      case 'child_report': {
        const { description, status, reason } = entry.content;
        return `child_report: ${description} ${status}${reason === null ? '' : ` ${reason}`}`;
      }
      case 'event':
        return `event: ${entry.content.event}${entry.content.reason === null ? '' : ` ${entry.content.reason}`}`;
      case 'compaction':
        return `compaction: ${entry.content.summary}`;
    }
  });
}

/** A `child_finished` notice in a parent's queue as stored, delivered or not. */
export interface ChildNotice {
  readonly seq: number;
  /** When a committed step of the parent received the notice; null while it waits. */
  readonly deliveredAt: Date | null;
  readonly payload: {
    readonly taskId: string;
    readonly status: string;
    readonly result?: { readonly report?: string };
    readonly failure?: { readonly reason: string };
  };
}

/** The runtime's end notices about `childId` in the parent's queue, by `seq`. */
export async function childNoticesOf(
  db: Database,
  parentId: string,
  childId: string,
): Promise<ChildNotice[]> {
  const rows = await db
    .select({
      seq: runtimeInbox.seq,
      deliveredAt: runtimeInbox.deliveredAt,
      payload: runtimeInbox.payload,
    })
    .from(runtimeInbox)
    .where(
      and(
        eq(runtimeInbox.recipientId, parentId),
        eq(runtimeInbox.kind, 'child_finished'),
      ),
    )
    .orderBy(asc(runtimeInbox.seq));

  return rows
    .map((row) => ({ ...row, payload: row.payload as ChildNotice['payload'] }))
    .filter((row) => row.payload.taskId === childId);
}

/**
 * The token ledger rows of an owner (`null` for the platform's own calls), of one task when `taskId` is given, in
 * order of the call: an embedding row tells itself by its model.
 */
export function ledgerRowsOf(
  db: Database,
  ownerId: string | null,
  taskId?: string,
) {
  return db
    .select({
      taskId: runtimeModelCalls.taskId,
      model: runtimeModelCalls.model,
      callId: runtimeModelCalls.callId,
      inputTokens: runtimeModelCalls.inputTokens,
      costUsd: runtimeModelCalls.costUsd,
    })
    .from(runtimeModelCalls)
    .where(
      and(
        ownerId === null
          ? isNull(runtimeModelCalls.ownerId)
          : eq(runtimeModelCalls.ownerId, ownerId),
        taskId === undefined ? undefined : eq(runtimeModelCalls.taskId, taskId),
      ),
    )
    .orderBy(asc(runtimeModelCalls.calledAt));
}

/** The audit rows of the tool calls one `run_code` run's script made, by number. */
export function codeCallRowsOf(
  db: Database,
  agentId: string,
  runCallId: string,
) {
  return db
    .select()
    .from(codeCalls)
    .where(
      and(
        eq(codeCalls.conversationId, agentId),
        eq(codeCalls.runCallId, runCallId),
      ),
    )
    .orderBy(asc(codeCalls.seq));
}

/** Every log record of one `run_code` run (its `runId` is the run's `callId`), in order. */
export function runLogsOf(harness: AgentsHarness, runId: string): LogRecord[] {
  return harness.logs.filter((record) => record.fields.runId === runId);
}

/** What the model got as the result of one of its earlier tool calls, as text. */
export function toolOutputOf(
  messages: readonly AgentTurnMessage[],
  toolCallId: string | undefined,
): string {
  for (const message of messages) {
    if (message.role !== 'tool') continue;

    const result = message.results.find(
      (candidate) => candidate.toolCallId === toolCallId,
    );

    if (result !== undefined) {
      return typeof result.output === 'string'
        ? result.output
        : JSON.stringify(result.output);
    }
  }

  throw new Error(
    `The model input holds no result of call ${String(toolCallId)}`,
  );
}

/**
 * The task list of a session as `<number> <status> <subject>` lines,
 * by number, read from `conversation_tasks`.
 */
export async function sessionTaskRowsOf(
  db: Database,
  sessionId: string,
): Promise<string[]> {
  const rows = await db
    .select({
      number: conversationTasks.number,
      status: conversationTasks.status,
      subject: conversationTasks.subject,
    })
    .from(conversationTasks)
    .where(eq(conversationTasks.conversationId, sessionId))
    .orderBy(asc(conversationTasks.number));

  return rows.map((row) => `${row.number} ${row.status} ${row.subject}`);
}

/** Agents the agent started, in the order of its starting calls (`start_agent`, `start_test_deep_agent`). */
export async function startedChildrenOf(
  harness: AgentsHarness,
  agentId: string,
): Promise<string[]> {
  const calls = await toolCallRowsOf(harness.db, agentId);
  return calls.flatMap((call) =>
    call.childTaskId === null ? [] : [call.childTaskId],
  );
}

/** Waits until the agent has started `count` children (1 by default) and returns the last of them. */
export async function startedChild(
  harness: AgentsHarness,
  agentId: string,
  count = 1,
): Promise<string> {
  const children = await waitFor(
    () => startedChildrenOf(harness, agentId),
    (started) => started.length >= count,
    `child ${count} of agent ${agentId}`,
  );

  const child = children[count - 1];
  if (child === undefined) {
    throw new Error(`agent ${agentId} started no child ${count}`);
  }

  return child;
}

/** The text of a data envelope as the model reads it. */
export function escaped(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
