import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import type { AgentHistoryEntry } from '@overture-os/agents';
import {
  availableTools,
  conversationMessages,
  createScriptedModel,
  registerServer,
  removeServer,
  typedText,
  type RecordedModelCall,
  type ReplyFromInput,
  type Script,
  type ScriptedAnswer,
  type ScriptedToolCall,
} from '@overture-os/agents/testing';
import {
  AGENTS_CONNECT_CONFIRMATION,
  CONNECT_SERVER_TOOL,
} from '@overture-os/contracts';
import { conversations, mcpAccounts } from '@overture-os/db';
import { newUser, waitFor } from '@overture-os/db/testing';
import {
  createFixtureFiles,
  FIXTURE_SHARED_TOKEN,
  fixtureCallsOf,
  holdCall,
  readFixtureLog,
} from '@overture-os/mcp-fixture';

import {
  codeCallRowsOf,
  createAgentsHarness,
  historyOf,
  setRootRecord,
  testRecord,
  toolCallRowsOf,
  toolOutputOf,
  waitForTaskStatus,
  type AgentsHarness,
  type TestRecord,
} from './support/agentsHarness';
import {
  BACKOFFICE_SERVER,
  connectAccount,
  LOGS_SERVER,
  runName,
  TRACKER_SERVER,
} from './support/mcp-servers';

/** Bound of one in-process test; the story settles far sooner. */
const TEST_TIMEOUT_MS = 180_000;

/** A server name the records name and the registry never holds. */
const GHOST_SERVER = runName('ghost');

/**
 * The tools every conversation root offers its model, before any server's tools: first the runtime tools — the task
 * list every agent has and the root's `start_deep_agent` — then the agent's own
 * tools every session has.
 */
const SESSION_TOOLS = [
  'task_create',
  'task_update',
  'task_get',
  'task_list',
  'start_deep_agent',
  // Every session is offered ask_user and read_skill, with or without a skill to read.
  'ask_user',
  'read_skill',
  // In the list from the start, whatever the mode of the turn: a call outside it is refused.
  'propose_steps',
  'start_trainer',
  'present',
  'notepad_create',
  'notepad_append',
  'notepad_replace',
  'notepad_read',
  'notepad_list',
  'read_tool_result',
  'search_tool_result',
  'read_file',
  'save_file',
  'run_code',
];

/** The run's tools as the model names them; the registry keeps a server's tools sorted by name. */
const LOGS_TOOLS = [
  `mcp__${LOGS_SERVER}__aggregate_logs`,
  `mcp__${LOGS_SERVER}__get_trace`,
  `mcp__${LOGS_SERVER}__search_logs`,
];

const BACKOFFICE_TOOLS = [
  `mcp__${BACKOFFICE_SERVER}__create_incident_note`,
  `mcp__${BACKOFFICE_SERVER}__get_order`,
  `mcp__${BACKOFFICE_SERVER}__search_orders`,
  `mcp__${BACKOFFICE_SERVER}__search_sent_mail`,
  `mcp__${BACKOFFICE_SERVER}__send_mail`,
];

const GET_TRACE = `mcp__${LOGS_SERVER}__get_trace`;
const SEARCH_ORDERS = `mcp__${BACKOFFICE_SERVER}__search_orders`;
const SEARCH_TICKETS = `mcp__${TRACKER_SERVER}__search_tickets`;

const TRACKER_TOOLS = [
  SEARCH_TICKETS,
  `mcp__${TRACKER_SERVER}__show_ticket_card`,
  `mcp__${TRACKER_SERVER}__suggest_meeting_slots`,
];

/** The tool the fixture gains in step 7 (`control.addTool`), and its name in the model's set. */
const ADDED_TOOL = 'count_errors';
const ADDED_TOOL_NAME = `mcp__${LOGS_SERVER}__${ADDED_TOOL}`;

/** Arguments that tell the calls of one tool apart in the fixture journal: one set per user and step. */
const TRACE_ANYA = { traceId: 'a'.repeat(32) };
const TRACE_BORIS = { traceId: 'b'.repeat(32) };
const TRACE_GLEB = { traceId: 'c'.repeat(32) };
const TRACE_AFTER_DISABLE = { traceId: 'd'.repeat(32) };

const ORDERS_WINDOW = {
  from: '2026-09-15T10:00:00.000Z',
  to: '2026-09-15T10:15:00.000Z',
} as const;

const ORDERS_ANYA = { ...ORDERS_WINDOW, pageSize: 1 };
const ORDERS_BORIS = { ...ORDERS_WINDOW, pageSize: 2 };
const ORDERS_GLEB = { ...ORDERS_WINDOW, pageSize: 3 };
/** the second agent's call of row 1 (Boris's is `ORDERS_BORIS`), and the calls that lose the account in rows 2 and 3. */
const ORDERS_SECOND_AGENT = { ...ORDERS_WINDOW, pageSize: 4 };
const ORDERS_REFRESH_REVOKED = { ...ORDERS_WINDOW, pageSize: 5 };
const ORDERS_ACCESS_REVOKED = { ...ORDERS_WINDOW, pageSize: 6 };
const TRACE_BEFORE_GATE = { traceId: 'e'.repeat(32) };
const TRACE_AFTER_GATE = { traceId: 'f'.repeat(32) };

/** The user messages of the story; each starts one turn of a root agent. */
const READ_LOGS = 'Read the payment trace';
const LOOK_AT_BACKOFFICE = 'Look at the back office';
const READ_BACKOFFICE = 'Read the back-office orders';
const AFTER_DISCONNECT = 'Carry on after the account change';
const AFTER_REFRESH = 'Carry on after the tool list change';
const AFTER_DISABLE = 'Read the trace once more';
const READ_ORDERS_TOGETHER = 'Read the orders now';
const READ_AFTER_REVOKE = 'Read the orders again';
const AFTER_LOSS = 'Carry on without the back office';
const READ_AFTER_401 = 'Read the orders after reconnecting';
const READ_TICKETS = 'Read the tickets';
const RUN_WRITE = 'Read both traces in a write run';

/** The answer of the model after the results of its calls: the turn ends. */
const TURN_DONE: ScriptedAnswer = { text: 'done' };

/** A turn of a root agent: the user's message and what the model answers it with. */
type Turns = Readonly<Record<string, ScriptedAnswer>>;

/**
 * A reply chosen by the latest message: a user message (or the task) gets its scripted answer, the
 * results of the model's own calls end the turn.
 */
function byMessage(turns: Turns): ReplyFromInput {
  return (messages) => {
    const last = conversationMessages(messages).at(-1);
    if (last?.role !== 'user') return TURN_DONE;

    const text = typedText(last.content);
    const answer = turns[text];
    if (answer === undefined) {
      throw new Error(`No scripted answer to the message "${text}"`);
    }

    return answer;
  };
}

/** A running root agent of one user and the model script that answers it. */
interface User {
  readonly ownerId: string;
  readonly agentId: string;
  readonly script: Script;
  readonly turns: Turns;
}

/** Starts a root agent of `ownerId` whose model answers by {@link byMessage}; its first turn is the task. */
async function startUser(
  harness: AgentsHarness,
  model: ReturnType<typeof createScriptedModel>,
  input: {
    readonly ownerId: string;
    readonly root: TestRecord;
    readonly task: string;
    readonly turns: Turns;
  },
): Promise<User> {
  const turns = { [input.task]: TURN_DONE, ...input.turns };

  const script = model.script({ task: input.task }, [], {
    thereafter: byMessage(turns),
  });

  await setRootRecord(harness.library, input.root);

  const { agentId } = await harness.sessions.start({
    ownerId: input.ownerId,
    prompt: input.task,
    description: input.task,
  });

  const user = { ownerId: input.ownerId, agentId, script, turns };
  await turnEnded(harness, user, modelCallsOf(turns[input.task]));
  return user;
}

/** One model call for a text answer, two for an answer with calls (the results end the turn). */
function modelCallsOf(answer: ScriptedAnswer | undefined): number {
  return (answer?.calls?.length ?? 0) > 0 ? 2 : 1;
}

/** Waits until the user's script answered `calls` model calls and the root waits after its turn. */
async function turnEnded(
  harness: AgentsHarness,
  user: User,
  calls: number,
): Promise<void> {
  await user.script.called(calls);
  await waitForTaskStatus(harness, user.agentId, user.ownerId, 'waiting');
}

/**
 * Sends `text` to the user's agent and waits until the turn it starts ends; returns the first model
 * call of the turn, whose tool set is the one built after everything that happened before the message.
 */
async function turn(
  harness: AgentsHarness,
  user: User,
  text: string,
): Promise<RecordedModelCall> {
  const before = user.script.calls.length;

  await harness.sessions.send({
    agentId: user.agentId,
    ownerId: user.ownerId,
    text,
  });

  await turnEnded(harness, user, before + modelCallsOf(user.turns[text]));
  const first = user.script.calls[before];
  if (first === undefined) {
    throw new Error(`The turn "${text}" made no model call`);
  }

  return first;
}

/**
 * A turn whose call loses the owner's account: the call puts one connection card, the user answers it «Not now», and
 * the turn goes on to its end without the server.
 */
async function turnWithoutSignIn(
  harness: AgentsHarness,
  user: User,
  text: string,
): Promise<void> {
  const openCards = async () =>
    (await harness.sessions.confirmations(user.agentId, user.ownerId)).filter(
      (card) =>
        card.kind === AGENTS_CONNECT_CONFIRMATION && card.status === 'open',
    );

  const decline = async () => {
    const [card] = await waitFor(
      openCards,
      (cards) => cards.length > 0,
      `the connection card of the turn "${text}"`,
    );

    expect(
      await harness.sessions.resolveConfirmation({
        decisionId: card?.decisionId ?? '',
        ownerId: user.ownerId,
        approve: false,
      }),
    ).toEqual({ outcome: 'resolved' });
  };

  await Promise.all([turn(harness, user, text), decline()]);
}

/** An agent's audit rows with the owner of their session: `<owner> <server>/<tool> <outcome>[ <reason>]`. */
async function auditOf(
  harness: AgentsHarness,
  agentId: string,
): Promise<string[]> {
  // The calls are folded from the agent's history; their owner is the owner of its session row.
  const [session] = await harness.db
    .select({ ownerId: conversations.ownerId })
    .from(conversations)
    .where(eq(conversations.id, agentId));

  const rows = await toolCallRowsOf(harness.db, agentId);
  return rows.map((row) =>
    [
      session?.ownerId,
      row.server === null ? row.tool : `${row.server}/${row.tool}`,
      row.outcome ?? '-',
      ...(row.refusalReason === null ? [] : [row.refusalReason]),
    ].join(' '),
  );
}

/** The fixture journal as `<source> <account> <tool>` lines, in arrival order. */
function journalLines(callLog: string): string[] {
  return readFixtureLog(callLog).map(
    (entry) => `${entry.source} ${entry.account} ${entry.tool}`,
  );
}

/** The value a `run_code` run returned, as the history keeps it (JSON text). */
function returnedBy(
  history: readonly AgentHistoryEntry[],
  runCallId: string,
): unknown {
  const entry = history.find(
    (candidate) =>
      candidate.kind === 'tool_result' &&
      candidate.content.callId === runCallId,
  );

  if (entry?.kind !== 'tool_result') {
    throw new Error(`The history holds no result of call ${runCallId}`);
  }

  return JSON.parse(entry.content.text ?? '') as unknown;
}

/** A read script that calls each tool and returns `<outcome> <reason>` of each refusal (or that the call passed). */
function refusalsScript(requests: readonly ScriptedToolCall[]): string {
  return [
    `const requests = ${JSON.stringify(requests.map((request) => [request.tool, request.args]))};`,
    'const ends = [];',
    'for (const [name, args] of requests) {',
    '  try { await callTool(name, args); ends.push("call passed"); } catch (error) { ends.push(error.outcome + " " + error.reason); }',
    '}',
    'return ends;',
  ].join('\n');
}

describe('enterprise-access / mcp-connect - agents integration (real Postgres + createAgents + MCP fixture process over HTTP)', () => {
  it(
    "every call carries only its owner's token on its own connection, a refused owner reaches no server in either mode or from a script, and registry and account changes reach the next model call without a restart",
    async () => {
      // Given: no server of this run in the registry; Anna and Boris may use `logs`, `backoffice` and `ghost`, Gleb
      // nothing; Anna's definition names every server (`*`), Boris's names `logs`, `backoffice` and `ghost`, which
      // is never registered
      const anya = await newUser();
      const boris = await newUser();
      const gleb = await newUser();
      const admin = await newUser();
      const everyServer = testRecord('every-server', { servers: ['*'] });

      const namedServers = testRecord('named-servers', {
        servers: [LOGS_SERVER, BACKOFFICE_SERVER, GHOST_SERVER],
      });

      const fixture = createFixtureFiles('mcp-connect');
      const model = createScriptedModel();

      const harness = await createAgentsHarness({
        model,
        fixture,
        mcpServers: [],
        access: {
          [anya]: [LOGS_SERVER, BACKOFFICE_SERVER, GHOST_SERVER],
          [boris]: [LOGS_SERVER, BACKOFFICE_SERVER, GHOST_SERVER],
        },
      });

      const { control } = harness.fixtureProcess;

      try {
        const anyaAgent = await startUser(harness, model, {
          ownerId: anya,
          root: everyServer,
          task: 'Anna investigates a failed payment',
          turns: {
            [READ_LOGS]: { calls: [{ tool: GET_TRACE, args: TRACE_ANYA }] },
            [LOOK_AT_BACKOFFICE]: {
              text: 'nothing to read in the back office',
            },
            [READ_BACKOFFICE]: {
              calls: [{ tool: SEARCH_ORDERS, args: ORDERS_ANYA }],
            },
            [AFTER_DISCONNECT]: TURN_DONE,
            [AFTER_REFRESH]: TURN_DONE,
            [AFTER_DISABLE]: {
              calls: [{ tool: GET_TRACE, args: TRACE_AFTER_DISABLE }],
            },
          },
        });

        const borisAgent = await startUser(harness, model, {
          ownerId: boris,
          root: namedServers,
          task: 'Boris checks the refunds',
          turns: {
            [READ_LOGS]: { calls: [{ tool: GET_TRACE, args: TRACE_BORIS }] },
            [READ_BACKOFFICE]: {
              calls: [{ tool: SEARCH_ORDERS, args: ORDERS_BORIS }],
            },
            [AFTER_DISCONNECT]: TURN_DONE,
          },
        });

        // An agent that declares servers has `connect_server` whether or not there is one to connect
        expect(availableTools(anyaAgent.script.calls[0])).toEqual([
          ...SESSION_TOOLS,
          CONNECT_SERVER_TOOL,
        ]);

        expect(availableTools(borisAgent.script.calls[0])).toEqual([
          ...SESSION_TOOLS,
          CONNECT_SERVER_TOOL,
        ]);

        await registerServer(harness.agents, {
          name: LOGS_SERVER,
          url: harness.fixtureProcess.sharedUrl('logs'),
          mode: 'shared',
          sharedToken: FIXTURE_SHARED_TOKEN,
        });

        expect(
          availableTools(await turn(harness, anyaAgent, READ_LOGS)),
        ).toEqual([...SESSION_TOOLS, ...LOGS_TOOLS, CONNECT_SERVER_TOOL]);

        expect(
          availableTools(await turn(harness, borisAgent, READ_LOGS)),
        ).toEqual([...SESSION_TOOLS, ...LOGS_TOOLS, CONNECT_SERVER_TOOL]);

        expect(journalLines(fixture.callLog)).toEqual([
          'logs shared get_trace',
          'logs shared get_trace',
        ]);

        expect(
          fixtureCallsOf(fixture.callLog, {
            tool: 'get_trace',
            args: TRACE_ANYA,
          }),
        ).toHaveLength(1);

        expect(
          fixtureCallsOf(fixture.callLog, {
            tool: 'get_trace',
            args: TRACE_BORIS,
          }),
        ).toHaveLength(1);

        expect(await auditOf(harness, anyaAgent.agentId)).toEqual([
          `${anya} ${LOGS_SERVER}/get_trace success`,
        ]);

        expect(await auditOf(harness, borisAgent.agentId)).toEqual([
          `${boris} ${LOGS_SERVER}/get_trace success`,
        ]);

        await registerServer(harness.agents, {
          name: BACKOFFICE_SERVER,
          url: harness.fixtureProcess.oauthUrl('backoffice'),
          mode: 'oauth',
        });

        const adminConnected = await connectAccount(
          harness,
          admin,
          BACKOFFICE_SERVER,
          { account: 'admin', isAdmin: true },
        );

        expect([
          adminConnected.outcome,
          adminConnected.server,
          adminConnected.target,
        ]).toEqual(['connected', BACKOFFICE_SERVER, 'admin']);

        expect(adminConnected.change?.added).toEqual([
          'create_incident_note',
          'get_order',
          'search_orders',
          'search_sent_mail',
          'send_mail',
        ]);

        expect(
          availableTools(await turn(harness, anyaAgent, LOOK_AT_BACKOFFICE)),
        ).toEqual([...SESSION_TOOLS, ...LOGS_TOOLS, CONNECT_SERVER_TOOL]);

        expect(
          (await harness.sessions.get(anyaAgent.agentId, anya)).status,
        ).not.toBe('failed');

        expect(
          (await harness.agents.mcpAccounts.connections(anya)).map(
            (c) => `${c.server} ${c.status}`,
          ),
        ).toEqual([`${BACKOFFICE_SERVER} needs_auth`]);

        // the servers Anna may use are of any mode, not only `oauth`
        expect(await harness.agents.mcpAccounts.usable(anya)).toEqual([
          BACKOFFICE_SERVER,
          LOGS_SERVER,
        ]);

        for (const [ownerId, account] of [
          [anya, 'anya'],
          [boris, 'boris'],
        ] as const) {
          expect(
            (
              await connectAccount(harness, ownerId, BACKOFFICE_SERVER, {
                account,
              })
            ).outcome,
          ).toBe('connected');
        }

        const anyaHeld = fixture.latch('anya-backoffice-call');
        fixture.setFaults([holdCall('search_orders', ORDERS_ANYA, anyaHeld)]);
        const anyaCallsBefore = anyaAgent.script.calls.length;

        await harness.sessions.send({
          agentId: anyaAgent.agentId,
          ownerId: anya,
          text: READ_BACKOFFICE,
        });

        await waitFor(
          () =>
            fixtureCallsOf(fixture.callLog, {
              tool: 'search_orders',
              args: ORDERS_ANYA,
            }),
          (calls) => calls.length === 1,
          "Anna's back-office call to reach the fixture",
        );

        expect(
          availableTools(await turn(harness, borisAgent, READ_BACKOFFICE)),
        ).toEqual([
          ...SESSION_TOOLS,
          ...BACKOFFICE_TOOLS,
          ...LOGS_TOOLS,
          CONNECT_SERVER_TOOL,
        ]);

        expect(
          (await harness.runtime.tasks.get(anyaAgent.agentId, anya)).status,
        ).toBe('running');

        anyaHeld.release();
        await turnEnded(harness, anyaAgent, anyaCallsBefore + 2);
        fixture.setFaults([]);

        expect(availableTools(anyaAgent.script.calls[anyaCallsBefore])).toEqual(
          [
            ...SESSION_TOOLS,
            ...BACKOFFICE_TOOLS,
            ...LOGS_TOOLS,
            CONNECT_SERVER_TOOL,
          ],
        );

        const anyaOrders = fixtureCallsOf(fixture.callLog, {
          tool: 'search_orders',
          args: ORDERS_ANYA,
        });

        const borisOrders = fixtureCallsOf(fixture.callLog, {
          tool: 'search_orders',
          args: ORDERS_BORIS,
        });

        expect(
          anyaOrders.map(
            (entry) => `${entry.source} ${entry.account} ${entry.mode}`,
          ),
        ).toEqual(['backoffice anya wait_for_file']);

        expect(
          borisOrders.map(
            (entry) => `${entry.source} ${entry.account} ${entry.mode}`,
          ),
        ).toEqual(['backoffice boris null']);

        expect(anyaOrders[0]?.tokenId).not.toBe(borisOrders[0]?.tokenId);

        expect(
          journalLines(fixture.callLog).filter((line) =>
            line.startsWith('backoffice'),
          ),
        ).toEqual([
          'backoffice anya search_orders',
          'backoffice boris search_orders',
        ]);

        expect(await auditOf(harness, anyaAgent.agentId)).toEqual([
          `${anya} ${LOGS_SERVER}/get_trace success`,
          `${anya} ${BACKOFFICE_SERVER}/search_orders success`,
        ]);

        expect(await auditOf(harness, borisAgent.agentId)).toEqual([
          `${boris} ${LOGS_SERVER}/get_trace success`,
          `${boris} ${BACKOFFICE_SERVER}/search_orders success`,
        ]);

        await harness.agents.mcpAccounts.disconnect(anya, BACKOFFICE_SERVER);

        expect(
          availableTools(await turn(harness, anyaAgent, AFTER_DISCONNECT)),
        ).toEqual([...SESSION_TOOLS, ...LOGS_TOOLS, CONNECT_SERVER_TOOL]);

        expect(
          (await harness.agents.mcpAccounts.connections(anya)).map(
            (c) => `${c.server} ${c.status}`,
          ),
        ).toEqual([`${BACKOFFICE_SERVER} needs_auth`]);

        expect(
          (await harness.agents.mcpAccounts.connections(boris)).map(
            (c) => `${c.server} ${c.status}`,
          ),
        ).toEqual([`${BACKOFFICE_SERVER} connected`]);

        expect(
          availableTools(await turn(harness, borisAgent, AFTER_DISCONNECT)),
        ).toEqual([
          ...SESSION_TOOLS,
          ...BACKOFFICE_TOOLS,
          ...LOGS_TOOLS,
          CONNECT_SERVER_TOOL,
        ]);

        const journalBeforeGleb = readFixtureLog(fixture.callLog).length;

        const statsBeforeGleb = [
          await control.stats('anya'),
          await control.stats('boris'),
        ];

        const glebRequests: ScriptedToolCall[] = [
          { tool: GET_TRACE, args: TRACE_GLEB },
          { tool: SEARCH_ORDERS, args: ORDERS_GLEB },
        ];

        const glebTask = 'Gleb reads what he may not';

        const glebScript = model.script({ task: glebTask }, [
          {
            calls: [
              ...glebRequests,
              {
                tool: 'run_code',
                args: {
                  description: 'Reading without access',
                  class: 'read',
                  script: refusalsScript(glebRequests),
                },
              },
            ],
          },
          { text: 'nothing was read' },
        ]);

        await setRootRecord(harness.library, everyServer);

        const { agentId: glebAgentId } = await harness.sessions.start({
          ownerId: gleb,
          prompt: glebTask,
          description: glebTask,
        });

        await glebScript.called(2);
        await waitForTaskStatus(harness, glebAgentId, gleb, 'waiting');

        expect(availableTools(glebScript.calls[0])).toEqual([
          ...SESSION_TOOLS,
          CONNECT_SERVER_TOOL,
        ]);

        const glebRunId = glebScript.calls[0]?.toolCallIds[2] ?? '';

        expect(await auditOf(harness, glebAgentId)).toEqual([
          `${gleb} ${GET_TRACE} refused tool_not_in_definition`,
          `${gleb} ${SEARCH_ORDERS} refused tool_not_in_definition`,
          `${gleb} run_code success`,
        ]);

        expect(
          returnedBy(await historyOf(harness, glebAgentId, gleb), glebRunId),
        ).toEqual(['refused no_access', 'refused no_access']);

        expect(
          (await codeCallRowsOf(harness.db, glebAgentId, glebRunId)).map(
            (row) =>
              `${row.seq} ${row.server}/${row.tool} ${row.outcome} ${row.refusalReason}`,
          ),
        ).toEqual([
          `1 ${LOGS_SERVER}/get_trace refused no_access`,
          `2 ${BACKOFFICE_SERVER}/search_orders refused no_access`,
        ]);

        expect(readFixtureLog(fixture.callLog)).toHaveLength(journalBeforeGleb);

        expect(
          harness.logs.filter(
            (record) =>
              record.message === 'mcp token issued' &&
              record.fields.ownerId === gleb,
          ),
        ).toEqual([]);

        expect([
          await control.stats('anya'),
          await control.stats('boris'),
        ]).toEqual(statsBeforeGleb);

        await control.addTool({ source: 'logs', name: ADDED_TOOL });

        const refreshed = await harness.agents.mcp.refreshTools(
          LOGS_SERVER,
          admin,
        );

        expect([refreshed.added, refreshed.removed]).toEqual([
          [ADDED_TOOL],
          [],
        ]);

        expect(
          availableTools(await turn(harness, anyaAgent, AFTER_REFRESH)),
        ).toEqual([
          ...SESSION_TOOLS,
          `mcp__${LOGS_SERVER}__aggregate_logs`,
          ADDED_TOOL_NAME,
          `mcp__${LOGS_SERVER}__get_trace`,
          `mcp__${LOGS_SERVER}__search_logs`,
          CONNECT_SERVER_TOOL,
        ]);

        await harness.agents.mcp.update(LOGS_SERVER, { enabled: false });

        expect(await harness.agents.mcpAccounts.usable(anya)).toEqual([
          BACKOFFICE_SERVER,
        ]);

        const journalBeforeDisabled = readFixtureLog(fixture.callLog).length;

        expect(
          availableTools(await turn(harness, anyaAgent, AFTER_DISABLE)),
        ).toEqual([...SESSION_TOOLS, CONNECT_SERVER_TOOL]);

        expect((await auditOf(harness, anyaAgent.agentId)).at(-1)).toBe(
          `${anya} ${GET_TRACE} refused tool_not_in_definition`,
        );

        expect(
          fixtureCallsOf(fixture.callLog, {
            tool: 'get_trace',
            args: TRACE_AFTER_DISABLE,
          }),
        ).toEqual([]);

        expect(readFixtureLog(fixture.callLog)).toHaveLength(
          journalBeforeDisabled,
        );
      } finally {
        try {
          await removeServer(harness.agents, LOGS_SERVER);
          await removeServer(harness.agents, BACKOFFICE_SERVER);
        } finally {
          await harness.close();
        }
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'two simultaneous calls spend one refresh and both pass, a lost account gives auth_required without a request to the server, a failing shared server blames no user, and an owner refused inside a script closes the code call as interrupted',
    async () => {
      // Given: `logs` and `tracker` with the shared token, `backoffice` with personal OAuth; the admin, Anna and
      // Boris have connected their `backoffice` accounts; Anna runs two agents that name every server. The owner
      // gate lets everyone through until the test refuses Anna (row 6)
      const anya = await newUser();
      const boris = await newUser();
      const admin = await newUser();
      const everyServer = testRecord('every-server', { servers: ['*'] });
      const fixture = createFixtureFiles('mcp-connect');
      const model = createScriptedModel();
      const refusedOwners: string[] = [];

      const harness = await createAgentsHarness({
        model,
        fixture,
        mcpServers: [],
        access: {
          [anya]: [LOGS_SERVER, BACKOFFICE_SERVER, TRACKER_SERVER],
          [boris]: [BACKOFFICE_SERVER],
        },
        refusedOwners,
      });

      const { control } = harness.fixtureProcess;

      try {
        for (const source of ['logs', 'tracker'] as const) {
          await registerServer(harness.agents, {
            name: runName(source),
            url: harness.fixtureProcess.sharedUrl(source),
            mode: 'shared',
            sharedToken: FIXTURE_SHARED_TOKEN,
          });
        }

        await registerServer(harness.agents, {
          name: BACKOFFICE_SERVER,
          url: harness.fixtureProcess.oauthUrl('backoffice'),
          mode: 'oauth',
        });

        // The authorization server numbers its access tokens in issue order: admin 1, Anna 2, Boris 3
        for (const [ownerId, account, isAdmin] of [
          [admin, 'admin', true],
          [anya, 'anya', false],
          [boris, 'boris', false],
        ] as const) {
          expect(
            (
              await connectAccount(harness, ownerId, BACKOFFICE_SERVER, {
                account,
                isAdmin,
              })
            ).outcome,
          ).toBe('connected');
        }

        const writeScript = twoTraceReadsScript();

        const anyaFirst = await startUser(harness, model, {
          ownerId: anya,
          root: everyServer,
          task: 'Anna reconciles the refunds',
          turns: {
            [READ_ORDERS_TOGETHER]: {
              calls: [{ tool: SEARCH_ORDERS, args: ORDERS_ANYA }],
            },
            [READ_AFTER_REVOKE]: {
              calls: [{ tool: SEARCH_ORDERS, args: ORDERS_REFRESH_REVOKED }],
            },
            [AFTER_LOSS]: TURN_DONE,
            [READ_AFTER_401]: {
              calls: [{ tool: SEARCH_ORDERS, args: ORDERS_ACCESS_REVOKED }],
            },
            [READ_TICKETS]: { calls: [{ tool: SEARCH_TICKETS, args: {} }] },
            [RUN_WRITE]: {
              calls: [
                {
                  tool: 'run_code',
                  args: {
                    description: 'Two traces',
                    class: 'write',
                    script: writeScript,
                  },
                },
              ],
            },
          },
        });

        const anyaSecond = await startUser(harness, model, {
          ownerId: anya,
          root: everyServer,
          task: 'Anna checks the chargebacks',
          turns: {
            [READ_ORDERS_TOGETHER]: {
              calls: [{ tool: SEARCH_ORDERS, args: ORDERS_SECOND_AGENT }],
            },
          },
        });

        const borisAgent = await startUser(harness, model, {
          ownerId: boris,
          root: everyServer,
          task: 'Boris checks the refunds',
          turns: {
            [READ_ORDERS_TOGETHER]: {
              calls: [{ tool: SEARCH_ORDERS, args: ORDERS_BORIS }],
            },
          },
        });

        const beforeRefresh = await accountRowOf(harness, anya);
        await expireAccount(harness, anya);
        await expireAccount(harness, boris);
        const refreshHeld = fixture.latch('anya-refresh');
        await control.holdRefresh({ account: 'anya', path: refreshHeld.path });
        const firstBefore = anyaFirst.script.calls.length;
        const secondBefore = anyaSecond.script.calls.length;
        const borisBefore = borisAgent.script.calls.length;

        await Promise.all(
          [anyaFirst, anyaSecond, borisAgent].map((user) =>
            harness.sessions.send({
              agentId: user.agentId,
              ownerId: user.ownerId,
              text: READ_ORDERS_TOGETHER,
            }),
          ),
        );

        await waitFor(
          async () => ({
            joined: harness.logs.some(
              (record) =>
                record.message === 'mcp token refresh joined' &&
                record.fields.ownerId === anya,
            ),
            refreshes: (await control.stats('anya')).refreshes,
          }),
          (seen) => seen.joined || seen.refreshes >= 2,
          "both of Anna's calls to reach her token",
        );

        await turnEnded(harness, borisAgent, borisBefore + 2);
        refreshHeld.release();

        await Promise.all([
          turnEnded(harness, anyaFirst, firstBefore + 2),
          turnEnded(harness, anyaSecond, secondBefore + 2),
        ]);

        await control.holdRefresh({ account: 'anya' });

        expect([
          (await control.stats('anya')).refreshes,
          (await control.stats('boris')).refreshes,
        ]).toEqual([1, 1]);

        expect((await auditOf(harness, anyaFirst.agentId)).at(-1)).toBe(
          `${anya} ${BACKOFFICE_SERVER}/search_orders success`,
        );

        expect((await auditOf(harness, anyaSecond.agentId)).at(-1)).toBe(
          `${anya} ${BACKOFFICE_SERVER}/search_orders success`,
        );

        expect(
          [ORDERS_BORIS, ORDERS_ANYA, ORDERS_SECOND_AGENT].flatMap((args) =>
            fixtureCallsOf(fixture.callLog, {
              tool: 'search_orders',
              args,
            }).map((entry) => `${entry.account} ${entry.tokenId}`),
          ),
        ).toEqual(['boris 4', 'anya 5', 'anya 5']);

        const afterRefresh = await accountRowOf(harness, anya);
        expect(afterRefresh?.accessToken).not.toBe(beforeRefresh?.accessToken);

        expect(afterRefresh?.refreshToken).not.toBe(
          beforeRefresh?.refreshToken,
        );

        expect(afterRefresh?.expiresAt?.getTime()).toBeGreaterThan(Date.now());

        await control.revoke({ account: 'anya', which: 'refresh' });
        await expireAccount(harness, anya);
        const lostAt = anyaFirst.script.calls.length;
        const beforeLoss = Date.now();
        await turnWithoutSignIn(harness, anyaFirst, READ_AFTER_REVOKE);

        expect((await auditOf(harness, anyaFirst.agentId)).at(-1)).toBe(
          `${anya} ${BACKOFFICE_SERVER}/search_orders auth_required`,
        );

        const lostCallId = anyaFirst.script.calls[lostAt]?.toolCallIds[0];

        expect(
          toolOutputOf(
            anyaFirst.script.calls[lostAt + 1]?.messages ?? [],
            lostCallId,
          ),
        ).toContain('The user refused to sign in.');

        expect(
          fixtureCallsOf(fixture.callLog, {
            tool: 'search_orders',
            args: ORDERS_REFRESH_REVOKED,
          }),
        ).toEqual([]);

        const endedRow = await accountRowOf(harness, anya);

        expect(endedRow).toMatchObject({
          accessToken: null,
          refreshToken: null,
          expiryWarning: null,
        });

        expect(endedRow?.expiresAt?.getTime()).toBeGreaterThanOrEqual(
          beforeLoss,
        );

        expect(await connectionLines(harness, anya)).toEqual([
          `${BACKOFFICE_SERVER} ended`,
        ]);

        expect(
          availableTools(await turn(harness, anyaFirst, AFTER_LOSS)),
        ).toEqual([
          ...SESSION_TOOLS,
          ...LOGS_TOOLS,
          ...TRACKER_TOOLS,
          CONNECT_SERVER_TOOL,
        ]);

        expect(await connectionLines(harness, boris)).toEqual([
          `${BACKOFFICE_SERVER} connected`,
        ]);

        expect((await control.stats('boris')).refreshes).toBe(1);

        // 3. the same loss through the other door: Anna connects again, then her live access token and her
        //    refresh tokens are revoked -> the server answers 401, the one refresh fails -> a card, «Not now»,
        //    `auth_required`, no token kept
        expect(
          (
            await connectAccount(harness, anya, BACKOFFICE_SERVER, {
              account: 'anya',
            })
          ).outcome,
        ).toBe('connected');

        await control.revoke({ account: 'anya', which: 'access' });
        await control.revoke({ account: 'anya', which: 'refresh' });
        const refreshesBefore401 = (await control.stats('anya')).refreshes;
        await turnWithoutSignIn(harness, anyaFirst, READ_AFTER_401);

        expect((await auditOf(harness, anyaFirst.agentId)).at(-1)).toBe(
          `${anya} ${BACKOFFICE_SERVER}/search_orders auth_required`,
        );

        expect((await control.stats('anya')).refreshes).toBe(
          refreshesBefore401 + 1,
        );

        expect(
          fixtureCallsOf(fixture.callLog, {
            tool: 'search_orders',
            args: ORDERS_ACCESS_REVOKED,
          }),
        ).toEqual([]);

        expect(await accountRowOf(harness, anya)).toMatchObject({
          accessToken: null,
          refreshToken: null,
        });

        expect(
          (
            await connectAccount(harness, anya, BACKOFFICE_SERVER, {
              account: 'anya',
            })
          ).outcome,
        ).toBe('connected');

        await control.revokeShared('tracker');
        await turn(harness, anyaFirst, READ_TICKETS);

        expect((await auditOf(harness, anyaFirst.agentId)).at(-1)).toBe(
          `${anya} ${TRACKER_SERVER}/search_tickets transport_failure`,
        );

        expect(
          harness.logs
            .filter(
              (record) =>
                record.message === 'tool call finished' &&
                record.fields.tool === 'search_tickets',
            )
            .map(
              (record) =>
                `${String(record.fields.outcome)} ${String(record.fields.reason)}`,
            ),
        ).toEqual(['transport_failure unauthorized']);

        expect(await accountRowOf(harness, anya)).toBeDefined();

        expect(await connectionLines(harness, anya)).toEqual([
          `${BACKOFFICE_SERVER} connected`,
        ]);

        // 6. owner gate inside a script: Anna's confirmed `write` run reads two traces; the first is held on the
        //    fixture, the gate starts refusing Anna, the first is released -> seq 1 `success`, seq 2 `interrupted`
        //    without a reason and never at the server, and her agent fails with `owner_disabled`
        const firstTraceHeld = fixture.latch('anya-first-trace');

        fixture.setFaults([
          holdCall('get_trace', TRACE_BEFORE_GATE, firstTraceHeld),
        ]);

        const runAt = anyaFirst.script.calls.length;

        await harness.sessions.send({
          agentId: anyaFirst.agentId,
          ownerId: anya,
          text: RUN_WRITE,
        });

        await waitFor(
          () => harness.sessions.get(anyaFirst.agentId, anya),
          (view) => view.status === 'awaiting_confirmation',
          'the request of the write run',
        );

        // The connection cards she refused above are in the list too, closed
        const request = (
          await harness.sessions.confirmations(anyaFirst.agentId, anya)
        ).find((card) => card.status === 'open');

        expect(
          await harness.sessions.resolveConfirmation({
            decisionId: request?.decisionId ?? '',
            ownerId: anya,
            approve: true,
          }),
        ).toEqual({ outcome: 'resolved' });

        await waitFor(
          () =>
            fixtureCallsOf(fixture.callLog, {
              tool: 'get_trace',
              args: TRACE_BEFORE_GATE,
            }),
          (calls) => calls.length === 1,
          "the run's first trace at the server",
        );

        refusedOwners.push(anya);
        firstTraceHeld.release();
        await waitForTaskStatus(harness, anyaFirst.agentId, anya, 'failed');
        fixture.setFaults([]);
        const runCallId = anyaFirst.script.calls[runAt]?.toolCallIds[0] ?? '';

        expect(
          (await codeCallRowsOf(harness.db, anyaFirst.agentId, runCallId)).map(
            (row) =>
              `${row.seq} ${row.server}/${row.tool} ${row.outcome} ${row.refusalReason}`,
          ),
        ).toEqual([
          `1 ${LOGS_SERVER}/get_trace success null`,
          `2 ${LOGS_SERVER}/get_trace interrupted null`,
        ]);

        expect(
          fixtureCallsOf(fixture.callLog, {
            tool: 'get_trace',
            args: TRACE_AFTER_GATE,
          }),
        ).toEqual([]);

        const failed = await harness.sessions.get(anyaFirst.agentId, anya);

        expect([failed.status, failed.failureReason]).toEqual([
          'failed',
          'owner_disabled',
        ]);
      } finally {
        try {
          for (const server of [
            LOGS_SERVER,
            BACKOFFICE_SERVER,
            TRACKER_SERVER,
          ]) {
            await removeServer(harness.agents, server);
          }
        } finally {
          await harness.close();
        }
      }
    },
    TEST_TIMEOUT_MS,
  );
});

function twoTraceReadsScript(): string {
  return [
    `await callTool(${JSON.stringify(GET_TRACE)}, ${JSON.stringify(TRACE_BEFORE_GATE)});`,
    `await callTool(${JSON.stringify(GET_TRACE)}, ${JSON.stringify(TRACE_AFTER_GATE)});`,
    'return "both traces read";',
  ].join('\n');
}

/** Moves the access end of the owner's `backoffice` account a minute into the past (the clock is never faked). */
async function expireAccount(
  harness: AgentsHarness,
  ownerId: string,
): Promise<void> {
  const moved = await harness.db
    .update(mcpAccounts)
    .set({ expiresAt: new Date(Date.now() - 60_000) })
    .where(
      and(
        eq(mcpAccounts.ownerId, ownerId),
        eq(mcpAccounts.server, BACKOFFICE_SERVER),
      ),
    )
    .returning({ ownerId: mcpAccounts.ownerId });

  if (moved.length !== 1) {
    throw new Error(`${ownerId} has no ${BACKOFFICE_SERVER} account to expire`);
  }
}

/** The owner's stored `backoffice` account, if any. */
async function accountRowOf(harness: AgentsHarness, ownerId: string) {
  const [row] = await harness.db
    .select()
    .from(mcpAccounts)
    .where(
      and(
        eq(mcpAccounts.ownerId, ownerId),
        eq(mcpAccounts.server, BACKOFFICE_SERVER),
      ),
    );

  return row;
}

/** The owner's account statuses as `<server> <status>` lines. */
async function connectionLines(
  harness: AgentsHarness,
  ownerId: string,
): Promise<string[]> {
  return (await harness.agents.mcpAccounts.connections(ownerId)).map(
    (c) => `${c.server} ${c.status}`,
  );
}
