import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createLatch, modelError } from '@overture-os/agents/testing';
import {
  AGENTS_QUESTION_CONFIRMATION,
  ASK_USER_TOOL,
  ConversationViewSchema,
  LiveEventSchema,
  type ConversationView,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';

import { runModel } from './support/access';
import { chatApi, expectBody, type ChatApi } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import { BUILTIN } from './support/library';
import { type NewUser, type Session } from './support/session';
import { openStream, type SseEvent, type SseStream } from './support/sseClient';
import { openSuiteRows, type SuiteRows } from './support/suite-rows';

/** Bound of one test; the rows and events settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;
/** The model of the file's built-in records: the chat and its agents run on it. */
const DEFAULT_MODEL = runModel('claude-haiku-5-5');
/** The title every first message gets. */
const GENERATED_TITLE = 'Conversation title';
/** The window of a history read, as a literal: the contract of the route. */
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

    if (parsed.type === 'change' && parsed.data.threadId === threadId) {
      return [
        ['change', parsed.data.kind, parsed.data.agentId]
          .filter((part) => part !== undefined)
          .join(' '),
      ];
    }
    if (parsed.type === 'attention' && parsed.data.threadId === threadId) {
      return [`attention ${parsed.data.event}`];
    }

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

function seqsOf(view: {
  readonly entries: readonly { seq: number }[];
}): number[] {
  return view.entries.map((entry) => entry.seq);
}

describe('live-feed / server - integration (real AppModule + real Postgres, scripted model)', () => {
  let harness: TestApp;
  let suiteRows: SuiteRows | undefined;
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

    suiteRows = await openSuiteRows(() => harness, {
      model: DEFAULT_MODEL,
      role: 'live-feed',
    });

    user = suiteRows.newUser;
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (harness === undefined) return;

    for (const opened of streams) opened.close();

    try {
      await suiteRows?.close();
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

  it(
    'a committed step sends entries (with the agent), state and attention to the owner only; a subagent answer gives no attention',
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

      // B writes last: every signal of A's is handed out before B's own answer
      const ownThread = await answered(apiB, other, 'LF-INT-1: B own question');

      for (const one of tabs) {
        await untilLine(one, failedThread, 'attention failure');

        // Row C: one failure, no answer
        expect(
          liveLines(one.events, failedThread).filter((line) =>
            line.startsWith('attention'),
          ),
        ).toEqual(['attention failure']);

        expect(threadsOn(one).has(ownThread)).toBe(false);
      }

      // B's stream carried B's conversation only
      expect(threadsOn(other)).toEqual(new Set([ownThread]));
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'windows from the end tile the history exactly once; the middle record opens with two reads',
    async () => {
      const a = await user();
      const api = chatApi(harness.app, a);

      const rootTask = 'LF-INT-3: a question';

      harness.model.script({ task: rootTask }, [], {
        thereafter: { text: 'Noted.' },
      });

      const { id: threadId } = await api.createThread();
      await api.send(threadId, rootTask);

      await waitFor(
        () => api.history(threadId),
        (view) =>
          view.chat.status === 'idle' &&
          view.entries.at(-1)?.kind === 'model_answer',
        'the first turn to settle',
      );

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
                       THEN jsonb_build_object('text', 'seeded ' || g, 'tools', '[]'::jsonb,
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
    },
    TEST_TIMEOUT_MS,
  );
});
