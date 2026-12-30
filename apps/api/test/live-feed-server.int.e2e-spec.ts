// live-feed / server - API integration (real AppModule + real Postgres, workers on, scripted model)
// Design Doc: docs/features/live-feed/design-server.md (v1.3), KD-1 .. KD-7, Flows 1-4, Contract Definitions, Data Model.
// PRD: docs/features/live-feed/prd.md FR-01, FR-02, FR-04, FR-05 (FR-03 is not built). UXRD: none for this part.
// Test type: Integration, run by `pnpm --filter api test:e2e` (never in the default `vitest run`).
// Run only against a test database (DATABASE_URL): this config migrates it on load.
//
// Harness, naming and isolation as in `runtime-fixes-send.int.e2e-spec.ts` and `agent-platform-chat.int.e2e-spec.ts`: `createTestApp({ workers: true })`,
// a unique user and a unique conversation per test, the SSE client of `support/sseClient.ts`, no sleeps (synchronise on events, rows and the
// scripted model's latches). A "no event" claim is never a timed wait: the hub hands signals out in commit order, so the test makes a later write
// of its own, waits for that write's event, and then reads what the stream carried before it.
//
// Budget: Integration 4, E2E 0. The browser half of the journey (a quiet screen, the window, the notification) is the part `web`.
//
// Proven elsewhere and not repeated here:
// - unit, `apps/api/src/chat/live-filter.spec.ts`: the rule "runtime signal -> events" (`running` -> none, `queued` -> `entries`, anything else ->
//   `entries` + `state`).
// - `agent-platform-chat.int.e2e-spec.ts` INT-4: another user's stream gets no `change` of the owner's tree and no text part; every route with
//   a conversation id answers a foreign id as a missing one, the `PUT /threads/:id/notification-level` row included (AC-05.3, NFR-03);
//   INT-3 A: a deleted conversation answers 404 on every route.
// - `conversation-search.int.e2e-spec.ts`: a `tool_result` match carries the `seq` of its entry.
// - `create-and-test-run.int.e2e-spec.ts`: what the test-run card shows.
// - contract schemas: `afterSeq` with `beforeSeq`, a negative or non-integer number (library behaviour of zod).
// - not automated: NFR-02 timing (an on-demand verify script); a fork starting without its own level (no copy code exists to regress).

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createLatch, modelError } from '@overture-os/agents/testing';
import {
  AgentPageViewSchema,
  AGENTS_QUESTION_CONFIRMATION,
  ASK_USER_TOOL,
  ConversationViewSchema,
  CurrentUserSchema,
  LiveEventSchema,
  READ_RECORD_TOOL,
  type AgentPageView,
  type ConversationView,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';

import {
  allowRole,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
} from './support/access';
import { chatApi, expectBody, expectError, type ChatApi } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  agentBody,
  BUILTIN,
  createRecord,
  pointBuiltinsAt,
  recordName,
} from './support/library';
import {
  createUser,
  seedSuperAdmin,
  signInWithPassword,
  type NewUser,
  type Session,
} from './support/session';
import { openStream, type SseEvent, type SseStream } from './support/sseClient';

/** Bound of one test; the rows and events settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;
/** The model of the file's built-in records: the chat and its agents run on it. */
const DEFAULT_MODEL = runModel('claude-haiku-5-5');
/** The title every first message gets. */
const GENERATED_TITLE = 'Conversation title';
/** The window of a history read (`HISTORY_PAGE_SIZE`, KD-5), as a literal: the contract of the route. */
const WINDOW = 100;
/** The kinds a feed never shows (design Terms: shown entry). */
const SERVICE_KINDS = [
  'tool_confirmation',
  'tool_decision',
  'tool_sent',
  'platform_message',
];

/** A `start_agent` call of a scripted answer for the built-in general agent. */
function startHelper(description: string, prompt: string) {
  return {
    tool: 'start_agent',
    args: { agent: BUILTIN.generalPurpose.name, description, prompt },
  };
}

/**
 * The `change` and `attention` events of one conversation as literal lines, in arrival order: `change <kind>`,
 * `change entries <agentId>`, `attention <event>`. Every event is checked against the contract schema.
 */
function liveLines(events: readonly SseEvent[], threadId: string): string[] {
  return events.flatMap((event) => {
    if (event.type !== 'change' && event.type !== 'attention') return [];
    const parsed = LiveEventSchema.parse({
      type: event.type,
      data: event.data,
    });
    if (parsed.type === 'change' && parsed.data.threadId === threadId)
      return [
        ['change', parsed.data.kind, parsed.data.agentId]
          .filter((part) => part !== undefined)
          .join(' '),
      ];
    if (parsed.type === 'attention' && parsed.data.threadId === threadId)
      return [`attention ${parsed.data.event}`];
    return [];
  });
}

/** Waits until the stream carried `line` of the conversation `count` times. */
function untilLine(
  stream: SseStream,
  threadId: string,
  line: string,
  count = 1,
): Promise<void> {
  return stream.until(
    (events) =>
      liveLines(events, threadId).filter((got) => got === line).length >= count,
    `${count} × "${line}" of ${threadId}`,
  );
}

/** Every thread id an event of the stream named. */
function threadsOn(stream: SseStream): Set<unknown> {
  return new Set(
    stream.events.flatMap((event) =>
      event.type === 'change' || event.type === 'attention'
        ? [(event.data as { threadId?: unknown }).threadId]
        : [],
    ),
  );
}

type WindowQuery = { beforeSeq: number } | { afterSeq: number } | undefined;

function windowQuery(query: WindowQuery): string {
  if (query === undefined) return '';
  return 'beforeSeq' in query
    ? `?beforeSeq=${query.beforeSeq}`
    : `?afterSeq=${query.afterSeq}`;
}

/** `GET /threads/:id/history` with a window query, 200. */
function threadWindow(
  api: ChatApi,
  threadId: string,
  query?: WindowQuery,
): Promise<ConversationView> {
  return expectBody(
    api.raw('get', `/threads/${threadId}/history${windowQuery(query)}`),
    200,
    ConversationViewSchema,
  );
}

/** `GET /agents/:id/history` with a window query, 200. */
function agentWindow(
  api: ChatApi,
  agentId: string,
  query?: WindowQuery,
): Promise<AgentPageView> {
  return expectBody(
    api.raw('get', `/agents/${agentId}/history${windowQuery(query)}`),
    200,
    AgentPageViewSchema,
  );
}

function seqsOf(view: {
  readonly entries: readonly { seq: number }[];
}): number[] {
  return view.entries.map((entry) => entry.seq);
}

describe('live-feed / server - integration (real AppModule + real Postgres, scripted model)', () => {
  let harness: TestApp;
  let admin: Session;
  let roleId: string | undefined;
  /** Every user the file made: deleted in `afterAll`, their conversations by cascade. */
  const users: string[] = [];
  let restoreBuiltins: (() => Promise<void>) | undefined;
  let restoreModels: (() => Promise<void>) | undefined;
  let user: (fields?: NewUser) => Promise<Session>;
  /** Streams the tests opened: closed in `afterAll` whatever a test left. */
  const streams: SseStream[] = [];

  async function stream(session: Session): Promise<SseStream> {
    const opened = await openStream(harness.app, session);
    streams.push(opened);
    await opened.next('ready');
    return opened;
  }

  beforeAll(async () => {
    harness = await createTestApp({ workers: true });
    harness.model.completeText({ text: GENERATED_TITLE });
    admin = await seedSuperAdmin(harness.app, `e2e-admin-${randomUUID()}`);
    users.push(admin.id);
    restoreModels = await useRunModels(harness.app, admin, {
      chat: { id: DEFAULT_MODEL, ...HAIKU_TEST_PRICES },
    });
    restoreBuiltins = await pointBuiltinsAt(harness.app, admin, DEFAULT_MODEL);
    const role = await allowRole(harness.app, admin, {
      name: 'live-feed',
      models: [DEFAULT_MODEL],
      servers: [],
    });
    roleId = role.id;
    user = async (fields) => {
      const session = await createUser(harness.app, admin, fields);
      users.push(session.id);
      await role.add(session);
      return session;
    };
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (harness === undefined) return;
    for (const opened of streams) opened.close();
    try {
      try {
        await restoreBuiltins?.();
        await restoreModels?.();
      } finally {
        await removeRunRows(harness.pool, {
          models: [DEFAULT_MODEL],
          roles: roleId === undefined ? [] : [roleId],
          users,
        });
      }
    } finally {
      await harness.close();
    }
  }, TEST_TIMEOUT_MS);

  /** Sends the first message of a new conversation and waits for its answer's `attention` on the stream. */
  async function answered(
    api: ChatApi,
    on: SseStream,
    first: string,
  ): Promise<string> {
    harness.model.script({ task: first }, [], {
      thereafter: { text: `Answer to: ${first}` },
    });
    const { id } = await api.createThread();
    await api.send(id, first);
    await untilLine(on, id, 'attention answer');
    return id;
  }

  // INT-1 -------------------------------------------------------------------------------------------------------------
  // AC: AC-01.1 "the signal names the conversation, the kind "new entries" and the agent that appended them."
  // AC: AC-01.2 (state) "the signal names the kind "conversation state"."
  // AC: AC-01.3 "the signal reaches only A's tabs."
  // AC: AC-01.4 "a decision opened in any agent of the conversation tree, the main agent finished its answer or the turn failed, then the owner's tabs get
  //   an attention event with the conversation and what happened, without the answer text; the end of a subagent's answer gives no attention event."
  // Catches: (1) one of the three attention writers (model step answer, tools step question, `failResult`) missing or sending the wrong event, so
  //   the user is not called about a decision or a failure; (2) a subagent's answer or the partial answer an interrupt writes announced as
  //   "answer ready"; (3) a `change` `entries` without the agent or with the root in place of the helper, so the web rereads the wrong feed;
  //   (4) the owner of an `attention` event taken wrongly, so a second user's stream receives it (the `conversation_change` channel carries
  //   its own owner: the chat INT-4 covers only the runtime channel).
  it(
    'INT-1 AC-01.1, AC-01.2, AC-01.3, AC-01.4: a committed step sends entries (with the agent), state and attention to the owner only; a subagent answer and a partial answer give no attention',
    async () => {
      const a = await user();
      const b = await user();
      const apiA = chatApi(harness.app, a);
      const apiB = chatApi(harness.app, b);
      const tabs = [await stream(a), await stream(a)];
      const [tab] = tabs;
      if (tab === undefined) throw new Error('no stream of A');
      const other = await stream(b);

      // Row A "answer": entries of the root, state, then exactly one `attention answer` with no text, on both tabs
      const answerThread = await answered(apiA, tab, 'LF-INT-1 A: a question');
      for (const one of tabs) {
        await untilLine(one, answerThread, 'attention answer');
        const lines = liveLines(one.events, answerThread);
        expect(lines).toContain(`change entries ${answerThread}`);
        expect(lines).toContain('change state');
        expect(lines.filter((line) => line.startsWith('attention'))).toEqual([
          'attention answer',
        ]);
        expect(
          one.events.find((event) => event.type === 'attention')?.data,
        ).toEqual({ threadId: answerThread, event: 'answer' });
      }

      // Rows B and E "decision at depth 2, a helper's entries": the helper asks while the root's next call is held
      const rootTask = 'LF-INT-1 B: start the helper';
      const helperTask = 'LF-INT-1 B: the helper assignment';
      const rootHeld = createLatch();
      harness.model.script(
        { task: rootTask },
        [
          { calls: [startHelper('LF helper', helperTask)] },
          { text: 'Helper started.', latch: rootHeld },
        ],
        { thereafter: { text: 'Report noted.' } },
      );
      harness.model.script(
        { task: helperTask },
        [
          {
            calls: [
              {
                tool: ASK_USER_TOOL,
                args: {
                  steps: [
                    {
                      kind: 'choice',
                      id: 'period',
                      header: 'Period',
                      question: 'Which period?',
                      options: [
                        { label: 'Week', description: 'The last week' },
                        { label: 'Month', description: 'The last month' },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
        { thereafter: { text: 'Helper done.' } },
      );
      const { id: helperThread } = await apiA.createThread();
      try {
        await apiA.send(helperThread, rootTask);
        await untilLine(tab, helperThread, 'attention decision');
        // The decision arrived while the root is still working: its held call has not answered
        expect(
          liveLines(tab.events, helperThread).filter((line) =>
            line.startsWith('attention'),
          ),
        ).toEqual(['attention decision']);
        const asking = await apiA.history(helperThread);
        const card = asking.decisions.find(
          (decision) => decision.kind === AGENTS_QUESTION_CONFIRMATION,
        );
        if (card === undefined) throw new Error("no card of A's helper");
        expect(card.agentId).not.toBe(helperThread);
        expect(await apiA.decide(card.decisionId, { approve: true })).toEqual({
          outcome: 'resolved',
        });
        await waitFor(
          () => apiA.history(helperThread),
          (view) => view.agents[0]?.status === 'completed',
          'the helper to finish',
        );
        rootHeld.open();
        // The root answers its held call, then the helper's report: two answers of the root
        await untilLine(tab, helperThread, 'attention answer', 2);
        for (const one of tabs) {
          await untilLine(one, helperThread, 'attention answer', 2);
          const lines = liveLines(one.events, helperThread);
          // The helper's own answer gave no attention: only the decision and the root's two answers
          expect(lines.filter((line) => line.startsWith('attention'))).toEqual([
            'attention decision',
            'attention answer',
            'attention answer',
          ]);
          expect(lines).toContain(`change entries ${card.agentId}`);
          expect(lines).toContain(`change entries ${helperThread}`);
        }
      } finally {
        rootHeld.open();
      }

      // Row C "failure": the root's model call fails and the turn ends
      const failingTask = 'LF-INT-1 C: the provider fails';
      harness.model.script({ task: failingTask }, [], {
        thereafter: modelError(),
      });
      const { id: failedThread } = await apiA.createThread();
      await apiA.send(failedThread, failingTask);
      await untilLine(tab, failedThread, 'attention failure');

      // Row D "interrupt with a partial answer": the partial answer is a record, and nobody is called about it
      const cutTask = 'LF-INT-1 D: interrupted with text';
      const nextTask = 'LF-INT-1 D: the next message';
      const textHeld = createLatch();
      harness.model.script({ task: cutTask }, [
        { text: ['Partial ', 'answer'], latchAfterText: textHeld },
      ]);
      harness.model.script({ task: nextTask }, [], {
        thereafter: { text: 'Whole answer.' },
      });
      const { id: cutThread } = await apiA.createThread();
      try {
        await apiA.send(cutThread, cutTask);
        await textHeld.reached();
        expect(await apiA.interrupt(cutThread)).toEqual({
          outcome: 'interrupted',
        });
        const cut = await waitFor(
          () => apiA.history(cutThread),
          (view) => view.chat.status === 'interrupted',
          'the interrupted chat',
        );
        expect(
          cut.entries.flatMap((entry) =>
            entry.kind === 'model_answer' ? [entry.content.text] : [],
          ),
        ).toEqual(['Partial answer']);
        await apiA.send(cutThread, nextTask);
        await untilLine(tab, cutThread, 'attention answer');
      } finally {
        textHeld.open();
      }

      // B writes last: every signal of A's is handed out before B's own answer
      const ownThread = await answered(apiB, other, 'LF-INT-1: B own question');

      for (const one of tabs) {
        await untilLine(one, cutThread, 'attention answer');
        // Row C: one failure, no answer
        expect(
          liveLines(one.events, failedThread).filter((line) =>
            line.startsWith('attention'),
          ),
        ).toEqual(['attention failure']);
        // Row D: the interrupt's partial answer gave entries and no attention; the only answer is the later one
        const lines = liveLines(one.events, cutThread);
        expect(lines.filter((line) => line.startsWith('attention'))).toEqual([
          'attention answer',
        ]);
        expect(lines).toContain(`change entries ${cutThread}`);
        expect(threadsOn(one).has(ownThread)).toBe(false);
      }
      // AC-01.3: B's stream carried B's conversation only
      expect(threadsOn(other)).toEqual(new Set([ownThread]));
    },
    TEST_TIMEOUT_MS,
  );

  // INT-2 -------------------------------------------------------------------------------------------------------------
  // AC: AC-01.2 "given the conversation's title or notification level changed, then the signal names the kind "conversation row in the list"; given the conversation is deleted,
  //   then the signal names the kind "chat deleted". Read-marks KD-3: a read mark sends `summary` too, so the user's other devices see it.
  // AC: AC-01.3 "the signal reaches only A's tabs"
  // Catches: (1) a delete whose event is lost because the hub looks the owner up from the root that is already marked deleted (KD-2), so the other
  //   tabs keep showing the conversation; (2) stop signals of the deleted tree leaking out as `change` after `deleted`; (3) mark-read sending
  //   no `summary`, so another device keeps the old mark (read-marks AC-15.1); (4) a rename or a generated title that reaches no
  //   list; (5) a `summary` or `deleted` handed to another user's stream.
  it(
    'INT-2 AC-01.2, AC-01.3: rename, title and mark-read send summary, delete sends one deleted with no stop noise',
    async () => {
      const a = await user();
      const b = await user();
      const apiA = chatApi(harness.app, a);
      const apiB = chatApi(harness.app, b);
      const tabs = [await stream(a), await stream(a)];
      const [tab] = tabs;
      if (tab === undefined) throw new Error('no stream of A');
      const other = await stream(b);

      // Row B "generated title": the first message's title reaches the list
      const kept = await answered(apiA, tab, 'LF-INT-2: the kept conversation');
      await untilLine(tab, kept, 'change summary');
      expect((await apiA.getThread(kept)).title).toBe(GENERATED_TITLE);

      // Row A "rename": one more summary on both tabs
      await apiA.renameThread(kept, 'LF-INT-2 renamed once');
      for (const one of tabs) await untilLine(one, kept, 'change summary', 2);

      // Row C "mark-read": the mark, then a rename; the mark's summary comes first, then the rename's
      const marks = tabs.map((one) => liveLines(one.events, kept).length);
      expect(
        (await apiA.raw('put', `/threads/${kept}/seen`, { throughSeq: 2 }))
          .status,
      ).toBe(204);
      expect((await apiA.history(kept)).seenThroughSeq).toBe(2);
      await apiA.renameThread(kept, 'LF-INT-2 renamed twice');
      for (const [index, one] of tabs.entries()) {
        await untilLine(one, kept, 'change summary', 4);
        expect(liveLines(one.events, kept).slice(marks[index])).toEqual([
          'change summary',
          'change summary',
        ]);
      }

      // Row D "delete": a conversation whose helper is working
      const rootTask = 'LF-INT-2 D: start the helper';
      const helperTask = 'LF-INT-2 D: the helper assignment';
      const helperHeld = createLatch();
      harness.model.script(
        { task: rootTask },
        [{ calls: [startHelper('LF busy helper', helperTask)] }],
        { thereafter: { text: 'Helper started.' } },
      );
      harness.model.script({ task: helperTask }, [
        { text: 'never answered', latch: helperHeld },
      ]);
      const { id: doomed } = await apiA.createThread();
      try {
        await apiA.send(doomed, rootTask);
        await helperHeld.reached();
        await untilLine(tab, doomed, 'attention answer');
        // The generated title's summary, then a write of the test's own: every earlier signal of the conversation
        // is on the tabs before the rename's summary
        await untilLine(tab, doomed, 'change summary');
        await apiA.renameThread(doomed, 'LF-INT-2 doomed');
        for (const one of tabs)
          await untilLine(one, doomed, 'change summary', 2);
        const before = tabs.map((one) => liveLines(one.events, doomed).length);

        await apiA.deleteThread(doomed);
        // A later write of the test's own: the stop signals of the deleted tree committed before it
        await apiA.renameThread(kept, 'LF-INT-2 renamed thrice');
        for (const [index, one] of tabs.entries()) {
          await untilLine(one, kept, 'change summary', 5);
          expect(liveLines(one.events, doomed).slice(before[index])).toEqual([
            'change deleted',
          ]);
        }
      } finally {
        helperHeld.open();
      }

      // AC-01.3: B's stream carried B's conversation only
      const ownThread = await answered(apiB, other, 'LF-INT-2: B own question');
      await untilLine(other, ownThread, 'change summary');
      expect(threadsOn(other)).toEqual(new Set([ownThread]));
    },
    TEST_TIMEOUT_MS,
  );

  // INT-3 -------------------------------------------------------------------------------------------------------------
  // AC: AC-02.1 "when a tab reads the last window, then it gets the last entries in order and a flag that older ones exist before them."
  // AC: AC-02.2 "it read the windows in a row from the last to the first, then it got every entry of the conversation exactly once, without gaps, and
  //   the first window has no flag of older entries."
  // AC: AC-02.4 "in two reads it gets an entry with its neighbours on both sides and flags that more entries exist further in each direction."
  // AC: AC-04.1, AC-04.2 "the details ... show the same as today, and reading a window does not gather the whole conversation history"
  // Catches: (1) a window that is off by one at its edge (the `limit + 1` read leaking its extra row, or `beforeSeq` including the named record),
  //   so a record is shown twice or never when the tab walks back; (2) the service kinds counted into the 100, or `hasOlder` true at the start of
  //   the conversation; (3) `nextAfterSeq` wrong after `afterSeq = s`; (4) the agent page route windowed differently from the conversation route;
  //   (5) the focus lost once the record that sets it is older than the window (the reason KD-6 reads a selection, not the window).
  // The root's first turn is real (a `read_record` call and a helper); the rest of both histories is written straight into `app.messages`
  // (precedent: `answerAndWait` of `threads.e2e-spec.ts`): shown messages with a service record between each two, so `seq` has gaps.
  it(
    'INT-3 AC-02.1, AC-02.2, AC-02.4, AC-04.1, AC-04.2: windows from the end tile the history exactly once; the middle record opens with two reads; the focus survives an old source record',
    async () => {
      const a = await user();
      const api = chatApi(harness.app, a);
      const record = await createRecord(
        harness.app,
        a,
        agentBody(recordName('LF-INT-3 record'), { model: DEFAULT_MODEL }),
      );
      const rootTask = 'LF-INT-3: read the record and start the helper';
      const helperTask = 'LF-INT-3: the helper assignment';
      harness.model.script(
        { task: rootTask },
        [
          {
            calls: [
              { tool: READ_RECORD_TOOL, args: { recordId: record.id } },
              startHelper('LF window helper', helperTask),
            ],
          },
        ],
        { thereafter: { text: 'Noted.' } },
      );
      harness.model.script({ task: helperTask }, [], {
        thereafter: { text: 'Helper done.' },
      });
      const { id: threadId } = await api.createThread();
      await api.send(threadId, rootTask);
      const settled = await waitFor(
        () => api.history(threadId),
        (view) =>
          view.chat.status === 'idle' &&
          view.pending.length === 0 &&
          view.agents[0]?.status === 'completed' &&
          view.entries.some((entry) => entry.kind === 'child_report') &&
          view.entries.at(-1)?.kind === 'model_answer',
        'the first turn to settle',
      );
      const helperId = settled.agents[0]?.agentId ?? '';

      /** The seqs of the shown records of a history, read by the test's own query. */
      const shownSeqs = async (conversationId: string): Promise<number[]> => {
        const { rows } = await harness.pool.query<{ seq: number }>(
          'SELECT seq FROM app.messages WHERE conversation_id = $1 AND kind <> ALL($2::text[]) ORDER BY seq',
          [conversationId, SERVICE_KINDS],
        );
        return rows.map((row) => row.seq);
      };
      /** Appends shown messages, each after a service record, until the history shows `total` records. */
      const seedTo = async (
        conversationId: string,
        total: number,
      ): Promise<number[]> => {
        const real = await shownSeqs(conversationId);
        await harness.pool.query(
          `INSERT INTO app.messages (conversation_id, seq, kind, content, call_id)
           SELECT $1, (SELECT max(seq) FROM app.messages WHERE conversation_id = $1) + g,
                  CASE WHEN g % 2 = 0 THEN 'user_message' ELSE 'tool_sent' END,
                  CASE WHEN g % 2 = 0
                       THEN jsonb_build_object('text', 'seeded ' || g, 'tools', '[]'::jsonb, 'schedule', NULL,
                                          'sentAt', '2026-01-01T00:00:00.000Z', 'files', '[]'::jsonb, 'mentions', '[]'::jsonb,
                                          'context', NULL, 'installationId', NULL)
                       ELSE jsonb_build_object('callId', 'seed-' || g, 'startedAt', '2026-01-01T00:00:00.000Z') END,
                  CASE WHEN g % 2 = 0 THEN NULL ELSE 'seed-' || g END
             FROM generate_series(1, $2::int) g`,
          [conversationId, (total - real.length) * 2],
        );
        return shownSeqs(conversationId);
      };
      const shown = await seedTo(threadId, 230);
      expect(shown).toHaveLength(230);

      // Row A "walk back": three windows tile the 230 shown records once each, in order
      const last = await threadWindow(api, threadId);
      const middle = await threadWindow(api, threadId, {
        beforeSeq: last.entries[0]?.seq ?? -1,
      });
      const first = await threadWindow(api, threadId, {
        beforeSeq: middle.entries[0]?.seq ?? -1,
      });
      expect(
        [last, middle, first].map((view) => [
          view.entries.length,
          view.hasOlder,
          view.nextAfterSeq,
        ]),
      ).toEqual([
        [WINDOW, true, null],
        [WINDOW, true, null],
        [30, false, null],
      ]);
      expect([...seqsOf(first), ...seqsOf(middle), ...seqsOf(last)]).toEqual(
        shown,
      );

      // Row B "middle record s": the window that ends with it, then the records after it
      const s = shown[114] ?? -1;
      const upTo = await threadWindow(api, threadId, { beforeSeq: s + 1 });
      const after = await threadWindow(api, threadId, { afterSeq: s });
      expect(seqsOf(upTo)).toEqual(shown.slice(15, 115));
      expect(upTo.hasOlder).toBe(true);
      expect(seqsOf(after)).toEqual(shown.slice(115, 215));
      expect(after.nextAfterSeq).toBe(shown[214]);

      // Row D "details beyond the window": the record the root read is still in focus
      const readSeq = settled.entries.find(
        (entry) =>
          entry.kind === 'tool_result' &&
          entry.content.tool === READ_RECORD_TOOL,
      )?.seq;
      expect(readSeq).toBeLessThan(last.entries[0]?.seq ?? -1);
      expect(last.focus).toMatchObject({ recordId: record.id, action: 'read' });

      // Row C "agent page": the helper's history is windowed the same way
      const helperShown = await seedTo(helperId, 130);
      expect(helperShown).toHaveLength(130);
      const helperLast = await agentWindow(api, helperId);
      const helperFirst = await agentWindow(api, helperId, {
        beforeSeq: helperLast.entries[0]?.seq ?? -1,
      });
      expect(
        [helperLast, helperFirst].map((view) => [
          view.entries.length,
          view.hasOlder,
        ]),
      ).toEqual([
        [WINDOW, true],
        [30, false],
      ]);
      expect([...seqsOf(helperFirst), ...seqsOf(helperLast)]).toEqual(
        helperShown,
      );
    },
    TEST_TIMEOUT_MS,
  );

  // INT-4 -------------------------------------------------------------------------------------------------------------
  // AC: AC-05.1 "Given the user chose nothing, then their default level is "all events", and conversations have no level of their own."
  // AC: AC-05.2 "Given the user chose a conversation's level on one device, when they open Overture OS on another, then the conversation has the same level."
  // AC: AC-01.2 (level) "given the conversation's ... notification level changed, then the signal names the kind "conversation row in the list""
  // Catches: (1) a level kept only in the request or the session (not persisted, or written to the wrong row), so a second device shows none;
  //   (2) the conversation level missing from one of the reads (list, `GET /threads/:id`, the history view), or `null` not resetting it;
  //   (3) a level change that sends no `summary`, so a second tab keeps the old level; (4) a value outside `NotificationLevel` accepted or
  //   overwriting the stored one; (5) one user's default level written to another's row.
  // Another user's conversation on this route is the `PUT /threads/:id/notification-level` row of the chat INT-4 matrix.
  it(
    'INT-4 AC-05.1, AC-05.2, AC-01.2: levels are stored per user and per conversation, read from a second session, and a conversation level change sends summary',
    async () => {
      const login = `e2e-${randomUUID()}`;
      const password = 'e2e-level-pass-12';
      const sessionOne = await user({ login, password });
      const sessionTwo = await signInWithPassword(harness.app, login, password);
      const bystander = await user();
      const one = chatApi(harness.app, sessionOne);
      const two = chatApi(harness.app, sessionTwo);
      const secondTab = await stream(sessionTwo);
      const myLevel = async (api: ChatApi) =>
        (await expectBody(api.raw('get', '/auth/me'), 200, CurrentUserSchema))
          .notificationLevel;
      /** The conversation's level in the three reads that carry it, as the second session sees them. */
      const levelsOf = async (threadId: string) => [
        (await two.getThread(threadId)).notificationLevel,
        (await two.listThreads()).threads.find(({ id }) => id === threadId)
          ?.notificationLevel,
        (await two.history(threadId)).thread.notificationLevel,
      ];
      const threadId = await answered(
        one,
        secondTab,
        'LF-INT-4: a conversation',
      );
      // A write of the test's own, so the summary of the generated title is behind
      await untilLine(secondTab, threadId, 'change summary');
      const setThreadLevel = (level: string | null) =>
        one.raw('put', `/threads/${threadId}/notification-level`, { level });

      // Row A "defaults"
      expect(await myLevel(two)).toBe('all');
      expect(await levelsOf(threadId)).toEqual([null, null, null]);

      // Row B "conversation level": written in one session, read in the other, with a summary for its tab
      expect((await setThreadLevel('decisions_and_failures')).status).toBe(204);
      await untilLine(secondTab, threadId, 'change summary', 2);
      expect(await levelsOf(threadId)).toEqual([
        'decisions_and_failures',
        'decisions_and_failures',
        'decisions_and_failures',
      ]);

      // Row C "user level": the user's own row only
      expect(
        (await one.raw('put', '/auth/me/notification-level', { level: 'off' }))
          .status,
      ).toBe(204);
      expect(await myLevel(two)).toBe('off');
      expect(await myLevel(chatApi(harness.app, bystander))).toBe('all');
      expect((await two.getThread(threadId)).notificationLevel).toBe(
        'decisions_and_failures',
      );

      // Row D "invalid": refused on both routes, the stored values stay
      for (const refused of [
        setThreadLevel('sometimes'),
        one.raw('put', '/auth/me/notification-level', { level: 'sometimes' }),
        one.raw('put', '/auth/me/notification-level', { level: null }),
      ])
        expect((await expectError(refused, 400)).errorCode).toBe(
          'VALIDATION_FAILED',
        );
      expect(await myLevel(two)).toBe('off');
      expect((await two.getThread(threadId)).notificationLevel).toBe(
        'decisions_and_failures',
      );

      // Row B, the reset: `null` is "as the default"
      expect((await setThreadLevel(null)).status).toBe(204);
      expect(await levelsOf(threadId)).toEqual([null, null, null]);
    },
    TEST_TIMEOUT_MS,
  );
});
