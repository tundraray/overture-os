import { createLogger } from '@overture-os/common';
import {
  type AgentContent,
  type AgentVersion,
  CLI_AGENT_TASK_TYPE,
  CODE_RUN_TASK_TYPE,
  RUN_CODE_TOOL,
  RunCodeArgsSchema,
} from '@overture-os/contracts';
import {
  CodeCallsRepository,
  MessagesRepository,
  ToolResultsRepository,
  type Database,
  Db,
} from '@overture-os/db';
import type { StepContext, Task } from '@overture-os/runtime';
import { z } from 'zod';
import {
  type AccessDeniedEntry,
  type AccessGate,
  type AuditRecord,
  type GateTool,
  OwnerDisabledError,
} from '../../access-gate';
import type { JsonSchemaObject } from '../../model/mastra-turn';
import type { RunStart } from '../../start/run-definition';
import type { CallState } from '../../session/call-state';
import type { McpAccounts } from '../../mcp/mcp-accounts';
import { CallRecords } from '../../session/call-records';
import { History } from '../../session/history';
import type { AgentTaskInput, Session } from '../../session/sessions';
import type { BaseAgent } from '../../agent/base-agent';
import { ChatAgent } from '../../agent/chat-agent';
import type { AgentTool, ToolCaller } from '../tool';
import { BackgroundRuns } from '../run-code/background-runs';
import {
  createMessageAgentTool,
  createStopAgentTool,
} from './agent-control-tools';
import { gateStart, type StartTarget } from './tool-gate';
import {
  type McpSessionTool,
  type SessionTool,
  sessionToolOf,
} from '../tool-registry';
import { checkCall } from '../call-check';
import { ToolRunner } from '../tool-runner';

// AC-03.1, AC-11.3, DC-6 (a refused call never reaches the server and carries its reason); data-model DC-27
// (nobody starts a deep agent's name with start_agent, the refusal says why); design-access.md DC-1, DC-4, AC-16.1,
// AC-17.1, AC-18.1 (the server–tool pair of a call from code, one audit record per refusal); tool-declaration.md (a
// call runs only from the turn's tools, with no second check of the gate).
const OWNER = 'user-1';
/** No query is made: the specs stop before any table is read. */
const DB = new Db({} as Database);

/** A uuid whose last group is `n`. */
function id(n: number): string {
  return `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
}

const MODEL = 'anthropic/claude-haiku-5-5';

const NO_TOOLS_CONTENT: AgentContent = {
  executor: 'model',
  prompt: 'Answer.',
  servers: [],
  model: MODEL,
  maxTurns: 10,
  agents: [],
  tools: [],
  skills: [],
};

/** An agent's run whose version names no tool and no server (code-execution AC-01.2, UC-3). */
const NO_TOOLS: RunStart = {
  version: {
    id: id(901),
    agentId: id(1),
    number: 1,
    personalOwnerId: null,
    kind: 'agent',
    content: NO_TOOLS_CONTENT,
  },
  name: 'no-tools',
  subagent: null,
  model: MODEL,
};

const CALLER: ToolCaller = {
  agentId: 'agent-1',
  ownerId: OWNER,
  rootId: 'agent-1',
  parentId: null,
  root: true,
  depth: 0,
  run: NO_TOOLS,
  servers: [],
  trainingId: null,
  fixedTasks: null,
  memory: null,
  payerId: OWNER,
  attendance: { kind: 'user' },
  listed: [],
  preloadedSkills: [],
  loadedSkills: [],
  candidates: [],
  connectable: [],
  ordinaryTools: new Set(),
};

const MCP_TOOL: McpSessionTool = {
  kind: 'external',
  name: 'mcp__logs__search',
  description: 'Search log lines',
  inputSchema: { type: 'object' },
  mcp: {
    name: 'mcp__logs__search',
    server: 'logs',
    tool: 'search',
    description: 'Search log lines',
    inputSchema: { type: 'object' },
    readOnly: true,
    serverReadOnly: true,
    overridden: false,
    enabled: true,
    isNew: false,
    display: {},
  },
  serverNote: '',
};

const START_AGENT_ARGS = z.object({
  description: z.string(),
  agent: z.string(),
  prompt: z.string(),
});
const START_AGENT_TOOL: SessionTool = {
  kind: 'runtime',
  name: 'start_agent',
  description: 'Start an agent',
  inputSchema: START_AGENT_ARGS,
  tool: {
    name: 'start_agent',
    description: 'Start an agent',
    argsSchema: START_AGENT_ARGS,
    mode: 'outside',
    execute: async () => ({ kind: 'done', outcome: 'success', text: '' }),
  },
};

interface CallCheckInput {
  readonly toolName: string;
  /** The turn's tools. */
  readonly sessionTools: readonly SessionTool[];
  readonly args: unknown;
}

const MCP_CALL: CallCheckInput = {
  toolName: 'mcp__logs__search',
  sessionTools: [START_AGENT_TOOL, MCP_TOOL],
  args: { query: 'error' },
};

const NO_SERVER_CALLS = async (): Promise<never> => {
  throw new Error('a check calls no server');
};

const SILENT = createLogger({ sinks: [], minLevel: 'error' });

const OUTSIDE = {
  signal: new AbortController().signal,
  logger: SILENT,
  guard: NO_SERVER_CALLS,
  toEnd: false,
  deadline: Number.MAX_SAFE_INTEGER,
  yieldSlot: () => {},
  description: 'Agent',
  authRequiredServers: new Set<string>(),
  signInHolds: true,
};

/** The gate double: the owner is on and has `pairs`, or is disabled. */
function gateOf(
  pairs: readonly string[] | 'owner_disabled',
): Pick<AccessGate, 'tools'> {
  return {
    tools: async () =>
      pairs === 'owner_disabled'
        ? { kind: 'owner_disabled' }
        : {
            kind: 'allowed',
            allows: ({ server, tool }: GateTool) =>
              pairs.includes(`${server}/${tool}`),
          },
  };
}

interface RunnerDoubles {
  readonly pairs?: readonly string[] | 'owner_disabled';
  readonly credentialsFor?: McpAccounts['credentialsFor'];
  readonly audits?: AuditRecord[];
  /** The tools of the caller's servers, one list per read; the last one stays. */
  readonly listings?: readonly (readonly McpSessionTool[])[];
}

/** A runner over the gate double whose client sends nothing: a call that reaches a server throws. */
function runnerOf(doubles: RunnerDoubles = {}): ToolRunner {
  const listings = [...(doubles.listings ?? [])];
  const runner = new ToolRunner(
    new CallRecords(
      new History(new MessagesRepository(DB)),
      new CodeCallsRepository(DB),
      new ToolResultsRepository(DB),
      new BackgroundRuns(),
      { after: async (text) => text },
      () => Promise.resolve(),
      (text) => text,
    ),
    { callTool: NO_SERVER_CALLS },
    { credentialsFor: doubles.credentialsFor ?? NO_SERVER_CALLS },
    gateOf(doubles.pairs ?? []),
    async (entry) => {
      doubles.audits?.push(entry);
    },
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
    { answer: NO_SERVER_CALLS },
    { request: NO_SERVER_CALLS },
    {
      declaredMcpTools: async () => [
        ...((listings.length > 1 ? listings.shift() : listings[0]) ?? []),
      ],
    },
    { holdChangeOf: async () => false },
  );
  return runner;
}

/** `checkCall` against the turn's tools; a check calls no server. */
function checkOf(input: CallCheckInput) {
  return checkCall(
    { callId: 'call-1', toolName: input.toolName, args: input.args },
    { sessionTools: input.sessionTools, caller: CALLER },
  );
}

const RUN_CODE_STUB: AgentTool = {
  name: RUN_CODE_TOOL,
  description: 'Runs a script',
  argsSchema: RunCodeArgsSchema,
  mode: 'outside',
  execute: async () => ({ kind: 'done', outcome: 'success', text: '' }),
};

/** `check` of a `run_code` call: every agent's own tool, as a child running `NO_TOOLS` has it. */
function checkRunCode(runClass: 'read' | 'write', script: string): Gate {
  const runCode = sessionToolOf(RUN_CODE_STUB, 'own', {
    servers: [],
    tools: [],
    root: false,
    startable: [],
    listDelegation: false,
    scripts: [],
  });
  return kindOf(
    checkOf({
      toolName: RUN_CODE_TOOL,
      sessionTools: [runCode],
      args: { description: 'Count errors', class: runClass, script },
    }),
  );
}

// code-execution AC-01.5, KD-9: direction-override and zero-width characters hide what a script does.
const HIDDEN_CODE_POINTS = [0x202e, 0x2067, 0x200b, 0x2060, 0xfeff];
// KD-9 (security review): a line terminator the card draws inside a line lets code after a `//` comment run unseen.
const INLINE_LINE_BREAKS = [
  ['a lone CR', String.fromCodePoint(0x0d)],
  ['U+2028', String.fromCodePoint(0x2028)],
  ['U+2029', String.fromCodePoint(0x2029)],
] as const;
const RUN_CLASSES = ['read', 'write'] as const;

/** DC-27: the text of a refusal of a deep agent's name says who starts it. */
const DEEP_AGENT_NAME: Gate = {
  kind: 'refused',
  reason: 'not_allowed',
  text: 'This name is a deep agent: only the main chat starts a deep agent, with start_deep_agent, after the user approves its brief.',
};

const START: StartTarget = { kind: 'name', recordKind: 'agent' };

type Gate =
  { kind: 'allowed' } | { kind: 'refused'; reason: string; text?: string };

function kindOf(gate: { kind: string; reason?: string }): Gate {
  return gate.kind === 'allowed'
    ? { kind: 'allowed' }
    : { kind: 'refused', reason: gate.reason ?? '' };
}

describe('a tool call is refused with its reason or allowed', () => {
  it.each<[string, () => Gate | Promise<Gate>, Gate]>([
    [
      "a tool outside the turn's tools",
      () =>
        kindOf(
          checkOf({
            ...MCP_CALL,
            toolName: 'mcp__backoffice__create_incident_note',
          }),
        ),
      { kind: 'refused', reason: 'tool_not_in_definition' },
    ],
    [
      'run_code in a session of a definition with tools: []',
      () => checkRunCode('read', 'return 1;'),
      { kind: 'allowed' },
    ],
    ...HIDDEN_CODE_POINTS.map(
      (codePoint): [string, () => Gate | Promise<Gate>, Gate] => [
        `run_code with U+${codePoint.toString(16).toUpperCase()} inside a string literal`,
        () =>
          checkRunCode(
            'write',
            `return "a${String.fromCodePoint(codePoint)}b";`,
          ),
        { kind: 'refused', reason: 'invalid_arguments' },
      ],
    ),
    ...RUN_CLASSES.map(
      (runClass): [string, () => Gate | Promise<Gate>, Gate] => [
        `run_code ${runClass} with the character written as an escape`,
        () => checkRunCode(runClass, 'return "a\\u202Eb";'),
        { kind: 'allowed' },
      ],
    ),
    ...INLINE_LINE_BREAKS.map(
      ([name, lineBreak]): [string, () => Gate | Promise<Gate>, Gate] => [
        `run_code with ${name} after a // comment`,
        () => checkRunCode('write', `// count only${lineBreak}return 1;`),
        { kind: 'refused', reason: 'invalid_arguments' },
      ],
    ),
    ...RUN_CLASSES.map(
      (runClass): [string, () => Gate | Promise<Gate>, Gate] => [
        `run_code ${runClass} with CRLF line ends`,
        () => checkRunCode(runClass, '// count only\r\nreturn 1;'),
        { kind: 'allowed' },
      ],
    ),
    ['a name of an agent', () => gateStart(START), { kind: 'allowed' }],
    [
      "a deep agent's name",
      () => gateStart({ kind: 'name', recordKind: 'deep_agent' }),
      DEEP_AGENT_NAME,
    ],
    ['a fork', () => gateStart({ kind: 'fork' }), { kind: 'allowed' }],
  ])('%s', async (_, gate, expected) => {
    expect(await gate()).toEqual(expected);
  });
});

/** An agent whose version names the `logs` server. */
const HELPER_VERSION: AgentVersion = {
  id: id(902),
  agentId: id(1),
  number: 1,
  personalOwnerId: null,
  kind: 'agent',
  content: { ...NO_TOOLS_CONTENT, servers: ['logs'] },
};

const HELPER_INPUT: AgentTaskInput = {};

const HELPER_RUN: RunStart = {
  version: HELPER_VERSION,
  name: 'helper',
  subagent: null,
  model: MODEL,
};

/** A changing tool the turn's tools lack, so the model step stored the name as asked, without a server. */
const OPEN_PURGE: CallState = {
  callId: 'call-1',
  origin: { kind: 'model' },
  answerSeq: 2,
  position: 0,
  tool: 'mcp__logs__purge',
  server: null,
  args: {},
  state: 'requested',
  sentAt: null,
  delegation: null,
  result: null,
};

const SESSION: Session = {
  taskId: CALLER.agentId,
  parentId: null,
  ownerId: OWNER,
  versionId: HELPER_VERSION.id,
  name: HELPER_RUN.name,
  origin: {
    recordId: id(1),
    kind: 'agent',
    version: 1,
    name: 'helper',
    author: { id: id(900), name: 'Anna' },
    builtinKey: null,
    subagent: null,
  },
  firstRun: true,
  description: 'Clean up',
  model: MODEL,
  reasoning: 'off',
  nextChoice: null,
  startCallId: null,
  forkedThroughSeq: null,
  turns: 0,
  interrupted: false,
  closed: false,
  lastInputTokens: null,
  overflowed: false,
  cli: null,
  createdAt: new Date(0),
};

function stepContext(): StepContext {
  return {
    taskId: CALLER.agentId,
    rootId: CALLER.rootId,
    parentId: null,
    ownerId: OWNER,
    depth: 0,
    type: 'chat',
    input: HELPER_INPUT,
    stepNo: 3,
    resumedAfterLoss: false,
    messages: [],
    signal: new AbortController().signal,
    deadline: Number.MAX_SAFE_INTEGER,
    yieldSlot: () => {},
    leaveInQueue: () => {},
    logger: SILENT,
    guard: NO_SERVER_CALLS,
    guardWithDelivery: NO_SERVER_CALLS,
  };
}

/** What one admission scenario gave: its end, the audit records and how many credentials were read. */
interface Admission {
  readonly end: string;
  readonly audits: readonly AuditRecord[];
  readonly credentialsRead: number;
}

const DENIED_SEARCH: AccessDeniedEntry = {
  kind: 'access_denied',
  actor: OWNER,
  objectType: 'tool',
  objectId: 'logs/search',
  outcome: 'rejected',
  reason: 'no_access',
};

/** Runs one scenario over a runner whose credentials read counts and answers `server_gone`. */
async function admission(
  pairs: readonly string[] | 'owner_disabled',
  act: (
    runner: ToolRunner,
    audits: AuditRecord[],
  ) => Promise<{ kind: string; reason?: string } | string>,
): Promise<Admission> {
  const audits: AuditRecord[] = [];
  let credentialsRead = 0;
  const runner = runnerOf({
    pairs,
    audits,
    listings: [[MCP_TOOL]],
    credentialsFor: async () => {
      credentialsRead += 1;
      return { kind: 'server_gone' };
    },
  });
  const end = await act(runner, audits).then(
    (result) =>
      typeof result === 'string'
        ? result
        : [result.kind, result.reason].filter(Boolean).join(' '),
    (error: unknown) =>
      error instanceof OwnerDisabledError
        ? `rejects ${error.code}`
        : Promise.reject(error),
  );
  return { end, audits, credentialsRead };
}

/** A call that passed `checkCall` against the turn's tools (the pair was allowed when the turn began). */
function resolvedSearch() {
  const checked = checkCall(
    { callId: 'call-1', toolName: MCP_TOOL.name, args: { query: 'error' } },
    { sessionTools: [MCP_TOOL], caller: CALLER },
  );
  if (checked.kind !== 'allowed')
    throw new Error('the call must pass the check');
  return checked.call;
}

describe("a call from code is admitted only when the gate allows its server–tool pair, with one audit record and no credentials asked otherwise; a call of the turn's tools runs without asking the gate again; a call outside them is refused without a confirmation", () => {
  it.each<[string, () => Promise<Admission>, Admission]>([
    [
      'a call from code to a pair the gate does not allow',
      () =>
        admission(['logs/tail'], (runner) =>
          runner.callFromCode(
            { name: MCP_TOOL.name, args: { query: 'error' } },
            {
              caller: CALLER,
              runClass: 'read',
              callId: 'run-1',
              signal: new AbortController().signal,
              logger: SILENT,
            },
          ),
        ),
      { end: 'refused no_access', audits: [DENIED_SEARCH], credentialsRead: 0 },
    ],
    [
      // The pair was taken away after the turn began: the call still reaches the credentials (tool-declaration.md).
      "a direct call of the turn's tools, its pair taken away since",
      () =>
        admission([], (runner) => runner.runOutside(resolvedSearch(), OUTSIDE)),
      { end: 'refused tool_not_in_definition', audits: [], credentialsRead: 1 },
    ],
    [
      "a changing tool outside the turn's tools in the tool step: no confirmation request, no audit, the agent goes on",
      () =>
        admission(['logs/search'], async (runner, audits) => {
          // The start and the tool step read only these of the agent's dependencies.
          const deps: Pick<
            BaseAgent,
            | 'runner'
            | 'audit'
            | 'history'
            | 'library'
            | 'sessions'
            | 'conversationRows'
            | 'ownTools'
          > = {
            library: {
              listVisible: async () => [],
              skills: async () => [],
              version: async () => HELPER_VERSION,
            } as unknown as BaseAgent['library'],
            sessions: {
              get: async () => SESSION,
            } as unknown as BaseAgent['sessions'],
            conversationRows: {
              recordCounts: async () => [],
              requestStart: async () => null,
            } as unknown as BaseAgent['conversationRows'],
            history: {
              lastMessage: async () => undefined,
              cardsPageBefore: async () => [],
              visible: async () => [],
            } as unknown as BaseAgent['history'],
            ownTools: {} as BaseAgent['ownTools'],
            runner,
            audit: async (entry) => {
              audits.push(entry);
            },
          };
          const ctx = stepContext();
          const agent = Object.assign(new ChatAgent(), deps, {
            logger: SILENT,
          } as object);
          await agent.start(ctx);
          // The turn's tools hold the server's read tool only.
          const result = await agent.toolStep(
            ctx,
            {
              entries: [],
              lastSeq: 0,
              session: SESSION,
              requestStart: null,
              calls: [OPEN_PURGE],
            },
            [OPEN_PURGE],
            {
              tools: [MCP_TOOL],
              connectable: [],
            },
          );
          return result.outcome;
        }),
      { end: 'continue', audits: [], credentialsRead: 0 },
    ],
  ])('%s', async (_, scenario, expected) => {
    expect(await scenario()).toEqual(expected);
  });
});

// agent-harness AC-02.2, AC-02.3, DC-2, KD-6: MCP arguments are held against the tool's stored JSON Schema; a
// refusal names each wrong argument and what was expected, its text bounded; a schema that cannot be built lets
// the call through unchecked, with the reason; a call from code gets the same text and one audit record.

/** The fixture's way of listing a tool: zod's JSON Schema of dialect 2020-12, no extra keys. */
const SEARCH_SCHEMA: JsonSchemaObject = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  properties: {
    query: { type: 'string' },
    limit: { type: 'integer', minimum: 1, maximum: 100 },
  },
  required: ['query'],
  additionalProperties: false,
};

/** A `pattern` nested in a `$defs` subschema and a `format` in a nested object. */
const PATTERN_SCHEMA: JsonSchemaObject = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  $defs: { hex: { type: 'string', pattern: '^[0-9a-f]{32}$' } },
  properties: {
    query: { $ref: '#/$defs/hex' },
    window: {
      type: 'object',
      properties: { from: { type: 'string', format: 'date-time' } },
    },
    limit: { type: 'integer' },
  },
  additionalProperties: false,
};

/** An enumeration behind a `$ref`, in a schema of dialect 2020-12. */
const SERVICE_SCHEMA: JsonSchemaObject = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  $defs: { service: { type: 'string', enum: ['checkout', 'billing'] } },
  properties: {
    query: { type: 'string' },
    service: { $ref: '#/$defs/service' },
  },
  required: ['query'],
};

const FIELD_NAMES = Array.from({ length: 60 }, (_, index) => `field${index}`);

/** Sixty string fields: a number in each makes an error longer than the bound. */
const WIDE_SCHEMA: JsonSchemaObject = {
  type: 'object',
  properties: Object.fromEntries(
    FIELD_NAMES.map((name) => [name, { type: 'string' }]),
  ),
};

/** `MCP_TOOL` listed with the given schema. */
function searchWith(inputSchema: JsonSchemaObject): McpSessionTool {
  return { ...MCP_TOOL, inputSchema, mcp: { ...MCP_TOOL.mcp, inputSchema } };
}

interface ArgumentCheck {
  readonly kind: string;
  readonly reason?: string;
  readonly text?: string;
  readonly unchecked?: string;
}

/** `check` of a call of `tool` with `args`. */
function argumentCheckOf(tool: SessionTool, args: unknown): ArgumentCheck {
  const checked = checkOf({
    toolName: tool.name,
    sessionTools: [tool],
    args,
  });
  if (checked.kind === 'allowed') {
    return {
      kind: 'allowed',
      ...(checked.unchecked === undefined
        ? {}
        : { unchecked: checked.unchecked }),
    };
  }
  return {
    kind: 'refused',
    reason: checked.reason,
    ...(checked.text === undefined ? {} : { text: checked.text }),
  };
}

describe('the arguments of a call are held against the tool schema: a refusal names each wrong argument and what was expected, an MCP schema that cannot be built lets the call through unchecked', () => {
  it.each<[string, () => ArgumentCheck, ArgumentCheck]>([
    [
      'an MCP call without a required argument',
      () => argumentCheckOf(searchWith(SEARCH_SCHEMA), { limit: 5 }),
      {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: "arguments must have required property 'query'",
      },
    ],
    [
      // security review: a server's regex or format is not run in the API process (ReDoS); the server checks it
      'an MCP schema with nested pattern and format checks only the type of a value that breaks them',
      () =>
        argumentCheckOf(searchWith(PATTERN_SCHEMA), {
          query: 'not-an-id',
          window: { from: 'yesterday' },
          limit: 'five',
        }),
      {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: 'arguments/limit must be integer',
      },
    ],
    [
      'an MCP call with a value outside an enumeration behind a $ref and without a required argument',
      () =>
        argumentCheckOf(searchWith(SERVICE_SCHEMA), { service: 'payments' }),
      {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: 'arguments must have required property \'query\', arguments/service must be one of: "checkout", "billing"',
      },
    ],
    [
      'a call whose arguments the model did not write as JSON',
      () => argumentCheckOf(START_AGENT_TOOL, null),
      {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: 'arguments: not valid JSON or cut off before their end, so the call did not run. Send all arguments again as one whole JSON object with every quote and line break inside strings escaped; if the object is large, make it smaller.',
      },
    ],
    [
      'an MCP call that fits the schema',
      () => argumentCheckOf(searchWith(SEARCH_SCHEMA), { query: 'error' }),
      { kind: 'allowed' },
    ],
    [
      'a built-in call with a number instead of a string',
      () =>
        argumentCheckOf(START_AGENT_TOOL, {
          agent: 'Reconcile',
          prompt: 'look',
          description: 5,
        }),
      {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: 'description: Invalid input: expected string, received number',
      },
    ],
    [
      'an MCP schema of an unknown dialect',
      () =>
        argumentCheckOf(
          searchWith({
            $schema: 'http://json-schema.org/draft-04/schema#',
            type: 'object',
          }),
          { query: 'error' },
        ),
      {
        kind: 'allowed',
        unchecked: expect.stringContaining('unsupported dialect') as string,
      },
    ],
    [
      'an MCP error longer than the bound',
      () =>
        argumentCheckOf(
          searchWith(WIDE_SCHEMA),
          Object.fromEntries(FIELD_NAMES.map((name, index) => [name, index])),
        ),
      {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: expect.stringMatching(
          /^arguments\/field0 must be string, [^]{967}\nresult cut by 1028 characters$/,
        ) as string,
      },
    ],
  ])('%s', (_, check, expected) => {
    expect(check()).toEqual(expected);
  });

  it('a call from code refused for its arguments carries the same error and one tool_call_refused record, and reaches no server', async () => {
    const audits: AuditRecord[] = [];
    const tool = searchWith(SEARCH_SCHEMA);
    const runner = runnerOf({
      pairs: ['logs/search'],
      audits,
      listings: [[tool]],
    });

    const execution = await runner.callFromCode(
      { name: tool.name, args: { limit: 5 } },
      {
        caller: CALLER,
        runClass: 'read',
        callId: 'run-1',
        signal: new AbortController().signal,
        logger: SILENT,
      },
    );

    expect(execution).toEqual({
      kind: 'refused',
      reason: 'invalid_arguments',
      text: "mcp__logs__search: refused, invalid_arguments (read run): arguments must have required property 'query'",
    });
    expect(audits).toEqual([
      {
        kind: 'tool_call_refused',
        actor: OWNER,
        objectType: 'tool',
        objectId: 'logs/search',
        outcome: 'rejected',
        reason: 'invalid_arguments',
      },
    ]);
  });
});

// Catches: a tool the administrator switched off during a long run that keeps working, and a changing tool a script found
// by search that is called without the user's decision.
describe('every call of a script is checked against the tools as they are at that call', () => {
  const PURGE: McpSessionTool = {
    ...MCP_TOOL,
    name: 'mcp__logs__purge',
    mcp: {
      ...MCP_TOOL.mcp,
      name: 'mcp__logs__purge',
      tool: 'purge',
      readOnly: false,
    },
  };
  const scopeOf = (runClass: 'read' | 'write') => ({
    caller: CALLER,
    runClass,
    ...(runClass === 'write'
      ? { confirmedCalls: [{ name: MCP_TOOL.name, changes: false }] }
      : {}),
    callId: 'run-1',
    signal: new AbortController().signal,
    logger: SILENT,
  });

  it('a tool switched off between two calls of one run', async () => {
    let credentialsRead = 0;
    const runner = runnerOf({
      pairs: ['logs/search'],
      listings: [
        [MCP_TOOL],
        [{ ...MCP_TOOL, mcp: { ...MCP_TOOL.mcp, enabled: false } }],
      ],
      credentialsFor: async () => {
        credentialsRead += 1;
        return { kind: 'server_gone' };
      },
    });
    const call = () =>
      runner.callFromCode({ name: MCP_TOOL.name, args: {} }, scopeOf('read'));

    await call();
    expect(credentialsRead).toBe(1);

    expect(await call()).toMatchObject({
      kind: 'refused',
      reason: 'tool_disabled',
    });
    expect(credentialsRead).toBe(1);
  });

  it.each([
    ['read', 'changing_in_read_run'],
    ['write', 'not_in_confirmed_script'],
  ] as const)(
    'a changing tool the confirmed code does not name, in a %s run',
    async (runClass, reason) => {
      const runner = runnerOf({ pairs: ['logs/purge'], listings: [[PURGE]] });

      expect(
        await runner.callFromCode(
          { name: PURGE.name, args: {} },
          scopeOf(runClass),
        ),
      ).toMatchObject({ kind: 'refused', reason });
    },
  );

  // Catches: a tool the user confirmed as reading that changes data under the same card.
  it('a tool confirmed as reading that became a changing one', async () => {
    const runner = runnerOf({
      pairs: ['logs/search'],
      listings: [[{ ...MCP_TOOL, mcp: { ...MCP_TOOL.mcp, readOnly: false } }]],
    });

    expect(
      await runner.callFromCode(
        { name: MCP_TOOL.name, args: {} },
        scopeOf('write'),
      ),
    ).toMatchObject({ kind: 'refused', reason: 'not_in_confirmed_script' });
  });
});

// Catches: a script its agent cannot stop, a script of another agent of the tree it can, and a message sent to a
// script, which has nobody to read it.
describe('an agent stops and messages only what it may in its tree', () => {
  const inTree = (taskId: string, type: string, parentId: string | null) =>
    ({
      taskId,
      type,
      parentId,
      ownerId: CALLER.ownerId,
      status: 'running',
      input: {},
    }) as Task;
  const TREE = [
    inTree(CALLER.agentId, 'chat', null),
    inTree('script-1', CODE_RUN_TASK_TYPE, CALLER.agentId),
    inTree('agent-2', 'agent', CALLER.agentId),
    inTree('script-2', CODE_RUN_TASK_TYPE, 'agent-2'),
  ];
  const stopped: string[] = [];
  const tasks = {
    listTree: async () => TREE,
    stop: async (taskId: string) => {
      stopped.push(taskId);
      return [taskId];
    },
  } as unknown as Parameters<typeof createStopAgentTool>[0]['tasks'];
  const inputOf = <Args>(args: Args) => ({
    args,
    caller: CALLER,
    callId: 'call-1',
    signal: new AbortController().signal,
    logger: SILENT,
    guard: NO_SERVER_CALLS,
    toEnd: false,
    deadline: Number.MAX_SAFE_INTEGER,
    yieldSlot: () => {},
  });

  it.each([
    ['its own script', 'script-1', { kind: 'done' }, ['script-1']],
    [
      "its subagent's script",
      'script-2',
      { kind: 'refused', reason: 'unknown_agent' },
      [],
    ],
  ])('stop_agent of %s', async (_, agentId, result, expected) => {
    stopped.length = 0;
    expect(
      await createStopAgentTool({ tasks }).execute(inputOf({ agentId })),
    ).toMatchObject(result);
    expect(stopped).toEqual(expected);
  });

  it('message_agent to its own script', async () => {
    const tool = createMessageAgentTool({
      tasks,
      revival: {} as Parameters<typeof createMessageAgentTool>[0]['revival'],
      cliAccess: { refusal: NO_SERVER_CALLS, startRefusal: NO_SERVER_CALLS },
    });
    expect(
      await tool.execute({
        ...inputOf({ agentId: 'script-1', message: 'hurry' }),
        effects: {
          enqueue: NO_SERVER_CALLS,
        } as unknown as Parameters<typeof tool.execute>[0]['effects'],
      }),
    ).toEqual({ kind: 'refused', reason: 'unknown_agent' });
  });

  // Catches: a CLI set to work while it would not take the user's own message, or a message of the agent held back.
  it.each([
    ['open to it', null, { kind: 'done' }, 1],
    [
      'on another computer',
      'other_desktop',
      { kind: 'refused', reason: 'other_desktop' },
      0,
    ],
  ] as const)('message_agent to a CLI %s', async (_, closed, result, sent) => {
    const asked: unknown[] = [];
    const messages: unknown[] = [];
    const tool = createMessageAgentTool({
      tasks: {
        get: async () => inTree(CALLER.agentId, 'chat', null),
        listTree: async () => [
          ...TREE,
          inTree('cli-1', CLI_AGENT_TASK_TYPE, CALLER.agentId),
        ],
      },
      revival: {} as Parameters<typeof createMessageAgentTool>[0]['revival'],
      cliAccess: {
        refusal: async (...of) => {
          asked.push(of);
          return closed;
        },
        startRefusal: NO_SERVER_CALLS,
      },
    });
    expect(
      await tool.execute({
        ...inputOf({ agentId: 'cli-1', message: 'go on' }),
        installationId: 'computer-1',
        effects: {
          enqueue: async (message: unknown) => {
            messages.push(message);
          },
        } as unknown as Parameters<typeof tool.execute>[0]['effects'],
      }),
    ).toMatchObject(result);
    expect(asked).toEqual([['cli-1', 'computer-1']]);
    expect(messages).toHaveLength(sent);
  });
});
