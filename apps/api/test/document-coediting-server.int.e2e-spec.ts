// document-coediting / server - API integration (real AppModule + real Postgres, workers on, scripted model)
// Design Doc: docs/features/document-coediting/design-server.md, KD-2 .. KD-7, Flows 1 .. 4, Contract Definitions, Invariants 1 .. 5.
// PRD: docs/features/document-coediting/prd.md FR-01 .. FR-06; DC-1 .. DC-9 of the design.
// Test type: Integration, run by `pnpm --filter api test:e2e` (never in the default `vitest run`).
// Run only against a test database (DATABASE_URL): this config migrates it on load.
//
// Harness as in `history-organisation-server.int.e2e-spec.ts`: `createTestApp({ workers: true })`, unique users per test, no
// sleeps (synchronise on rows, events and the database's lock waits). The chat answers by a script keyed by the user's whole
// message (the scripted model drops the sent line); the one message with a mention is answered by a marker (`support/chat-replies.ts`).
// A "no event" claim is never a timed wait: signals are handed out in commit order, so the test waits for the event of its last write
// and counts what came before it. The read-only rule is driven by the `trainings` row of the conversation, written over the pool: it
// is the row the rule reads (a training whose root is not finished, a test run).
//
// Budget (part server): Integration 4 of 5, E2E 0.
//
// Proven elsewhere and not repeated here:
// - unit `packages/agents/src/tools/notepad/notepad-documents.spec.ts`: the version and proposal rule over the repository (kinds,
//   authors, the base kept, a refusal that writes nothing, accept by the last author, reject without a version, save keeps the
//   proposal). Here the same rule runs on the real SQL: the conditional updates, the row lock and the commit.
// - unit `packages/ui/src/documents/line-diff.test.ts`: the diff of the clients.
// - `self-learning-notepad.int.e2e-spec.ts`: another user's conversation answers 404 on the list and the document; the deep
//   agent's report document and `notepad_past`.
// - contract schemas: the text limit and the version number of the bodies (library behaviour of zod).
// - not automated: the trainer's reading of a report with a pending proposal (AC-02.4; `latestReport` and `findInRun` select no
//   proposal column, and a training run needs a whole trainer script); the past documents with a pending proposal (the same
//   `findPast` query without the proposal column); a write over `DOCUMENT_MAX_CHARS` into the proposal (the unit table's row).

import { randomUUID } from 'node:crypto';
import { NotepadDocuments } from '@overture-os/agents';
import { type ScriptedToolCall, userText } from '@overture-os/agents/testing';
import {
  type ConversationView,
  DocumentSchema,
  DocumentVersionSchema,
  DocumentVersionsViewSchema,
  documentLine,
  LiveEventSchema,
  type MentionRef,
  NOTEPAD_APPEND_TOOL,
  NOTEPAD_CREATE_TOOL,
  NOTEPAD_LIST_TOOL,
  NOTEPAD_READ_TOOL,
  SendMessageResponseSchema,
  ThreadDocumentsViewSchema,
  ThreadSummarySchema,
} from '@overture-os/contracts';
import { Db, DocumentsRepository } from '@overture-os/db';
import { waitFor } from '@overture-os/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  allowRole,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
} from './support/access';
import {
  type ChatApi,
  chatApi,
  expectBody,
  expectError,
  type Method,
} from './support/api';
import { chatReplies } from './support/chat-replies';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  createRecord,
  deepAgentBody,
  pointBuiltinsAt,
  recordName,
} from './support/library';
import {
  briefTask,
  startDeepAgentInChat,
  toolResultsOf,
  untilAgentStatus,
} from './support/record-tools';
import {
  apiRequest,
  createUser,
  seedSuperAdmin,
  type Session,
} from './support/session';
import { openStream, type SseEvent, type SseStream } from './support/sseClient';

/** Bound of one test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 300_000;
/** The model of the file's built-in records and of its deep agent. */
const DEFAULT_MODEL = runModel('claude-haiku-5-5');

let harness: TestApp;

/** A decision's proposal time where the document has no proposal. */
const NO_PROPOSAL = '2026-01-01T00:00:00.000Z';

/** The name of every user of this file, as the versions they make show it. */
const PERSON = 'Anna Person';

/** Waits until the conversation is free and its last entry is the answer `text`. */
function untilAnswered(
  api: ChatApi,
  threadId: string,
  text: string,
): Promise<ConversationView> {
  return waitFor(
    () => api.history(threadId),
    (view) => {
      const last = view.entries.at(-1);
      return (
        view.chat.status === 'idle' &&
        view.pending.length === 0 &&
        last?.kind === 'model_answer' &&
        last.content.text === text
      );
    },
    `the answer "${text}" in ${threadId}`,
  );
}

/**
 * One turn of the chat: the message `text` (unique per call), answered by `calls` in one step and then a text. A new
 * conversation when `threadId` is not given. Returns the conversation and its view after the answer.
 */
async function turn(
  api: ChatApi,
  threadId: string | undefined,
  text: string,
  calls: readonly ScriptedToolCall[] = [],
): Promise<{ threadId: string; view: ConversationView }> {
  const answer = `${text} answered.`;
  harness.model.script({ task: text }, calls.length === 0 ? [] : [{ calls }], {
    thereafter: { text: answer },
  });
  const id = threadId ?? (await api.createThread()).id;
  await api.send(id, text);
  return { threadId: id, view: await untilAnswered(api, id, answer) };
}

/** The routes of one document as its owner calls them; a decision names the proposal that stands now. */
function documentRoutes(api: ChatApi, documentId: number) {
  const path = `/documents/${documentId}`;
  const get = async () => {
    const document = await expectBody(
      api.raw('get', path),
      200,
      DocumentSchema,
    );
    if (document.access !== 'owner') throw new Error(`${path} is not his own`);
    return document;
  };
  const proposalAt = async () => (await get()).proposal?.at ?? NO_PROPOSAL;
  return {
    path,
    get,
    versions: () =>
      expectBody(
        api.raw('get', `${path}/versions`),
        200,
        DocumentVersionsViewSchema,
      ),
    version: (version: number) =>
      expectBody(
        api.raw('get', `${path}/versions/${version}`),
        200,
        DocumentVersionSchema,
      ),
    save: (text: string, expectedVersion: number) =>
      api.raw('put', path, { text, expectedVersion }),
    revert: (version: number, expectedVersion: number) =>
      api.raw('post', `${path}/revert`, { version, expectedVersion }),
    accept: async (expectedVersion: number) =>
      api.raw('post', `${path}/proposal/accept`, {
        expectedVersion,
        expectedProposalAt: await proposalAt(),
      }),
    reject: async () =>
      api.raw('post', `${path}/proposal/reject`, {
        expectedProposalAt: await proposalAt(),
      }),
  };
}

/** The documents of a conversation as its owner lists them. */
async function documentsOf(api: ChatApi, threadId: string) {
  return (
    await expectBody(
      api.raw('get', `/threads/${threadId}/documents`),
      200,
      ThreadDocumentsViewSchema,
    )
  ).documents;
}

/** The versions as short rows: number, kind, writer, person, source of a revert. */
async function versionRows(routes: ReturnType<typeof documentRoutes>) {
  return (await routes.versions()).versions.map(
    ({ version, kind, writer, person, revertedFrom }) => [
      version,
      kind,
      writer,
      person,
      revertedFrom,
    ],
  );
}

/** How many `change documents` events of the conversation the stream carried. */
function documentSignals(events: readonly SseEvent[], threadId: string) {
  return events.filter((event) => {
    if (event.type !== 'change') return false;
    const parsed = LiveEventSchema.parse({
      type: event.type,
      data: event.data,
    });
    return (
      parsed.type === 'change' &&
      parsed.data.threadId === threadId &&
      parsed.data.kind === 'documents'
    );
  }).length;
}

describe('document-coediting / server - integration (real AppModule + real Postgres, scripted model)', () => {
  let admin: Session;
  let roleId: string | undefined;
  /** Every user the file made: deleted in `afterAll`, their conversations and documents by cascade. */
  const users: string[] = [];
  let restoreBuiltins: (() => Promise<void>) | undefined;
  let restoreModels: (() => Promise<void>) | undefined;
  let user: () => Promise<Session>;
  let replies: ReturnType<typeof chatReplies>;
  /** Streams the tests opened: closed in `afterAll` whatever a test left. */
  const streams: SseStream[] = [];

  beforeAll(async () => {
    harness = await createTestApp({ workers: true });
    harness.model.completeText({ text: 'Conversation title' });
    replies = chatReplies(harness.model);
    admin = await seedSuperAdmin(harness.app, `e2e-admin-${randomUUID()}`);
    users.push(admin.id);
    restoreModels = await useRunModels(harness.app, admin, {
      chat: { id: DEFAULT_MODEL, ...HAIKU_TEST_PRICES },
    });
    restoreBuiltins = await pointBuiltinsAt(harness.app, admin, DEFAULT_MODEL);
    const role = await allowRole(harness.app, admin, {
      name: 'document-coediting',
      models: [DEFAULT_MODEL],
      servers: [],
    });
    roleId = role.id;
    user = async () => {
      const session = await createUser(harness.app, admin, { name: PERSON });
      users.push(session.id);
      await role.add(session);
      return session;
    };
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    for (const stream of streams) stream.close();
    if (harness === undefined) return;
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

  // INT-1 -------------------------------------------------------------------------------------------------------------
  // AC: DC-4 "two writes of agents from parallel steps into one document lose neither: the second is refused and repeated".
  //   KD-2 race "the agent read before the first edit, the user saved, the agent writes — refused, on the repeat a
  //   proposal". DC-5, Flow 3 "a reject racing an accept, or an accept racing a reject, answers no proposal". KD-4 "two saves
  //   from one version: the second is a version conflict".
  // Business constraints: data integrity under concurrency (Invariants 1, 3, 4: versions without gaps, one proposal, a write
  //   changes the pointer or the proposal).
  // Method: two real transactions. The first writes and holds its transaction open; the second starts and the test waits until
  //   Postgres reports it waiting for the row lock; then the first commits and the second finishes on the committed row.
  // Catches: (1) a stale check read outside the lock (the second writer also writes: a lost write or a gap in the numbers);
  //   (2) a refused write that leaves a version or a proposal; (3) an agent's write after the user's save that changes the
  //   saved text; (4) a reject that empties a proposal an accept already took, or an accept after a reject that writes a version.
  it(
    'INT-1 DC-4, DC-5, KD-2, KD-4: of two concurrent writes to one document the second waits for the row and is refused on what the first committed; nothing is lost and the numbers have no gaps',
    async () => {
      const owner = await user();
      const api = chatApi(harness.app, owner);
      const { threadId: root } = await turn(
        api,
        undefined,
        `DC1 ${randomUUID()}`,
      );
      const db = harness.app.get(Db);
      const rows = harness.app.get(DocumentsRepository);
      const documents = harness.app.get(NotepadDocuments);
      const scope = { rootId: root };

      const created = () =>
        db.transaction(() =>
          documents.create({
            conversationId: root,
            title: 'DC1 doc',
            description: 'DC1',
            report: false,
            text: 'Intro.',
            authorId: root,
          }),
        );
      /** What a tool reads before it writes. */
      const read = async (id: number) => {
        const row = await rows.findInNotepad(scope, id);
        if (row === undefined) throw new Error(`no document ${id}`);
        return row;
      };
      /** The time of the proposal a person decides on. */
      const proposalAt = async (id: number) => {
        const at = (await rows.find(id))?.proposalAt;
        if (at == null) throw new Error(`no proposal in ${id}`);
        return at.toISOString();
      };
      const append = (text: string) => ({ kind: 'append' as const, text });
      const userRead = { conversationId: root, userId: owner.id };

      /** Backends of this database waiting for a lock while updating `documents`. */
      const waitingOnDocuments = async () =>
        (
          await harness.pool.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%"documents"%'`,
          )
        ).rows[0]?.n ?? 0;

      /** Runs `first` in a transaction held open until `second`, in its own, waits for the row; returns both outcomes. */
      async function race<F, S>(
        first: () => Promise<F>,
        second: () => Promise<S>,
      ): Promise<{ first: F; second: S }> {
        let markWritten = () => {};
        const written = new Promise<void>((resolve) => {
          markWritten = resolve;
        });
        let commit = () => {};
        const committed = new Promise<void>((resolve) => {
          commit = resolve;
        });
        const firstRun = db.transaction(async () => {
          const outcome = await first();
          markWritten();
          await committed;
          return outcome;
        });
        await Promise.race([written, firstRun]);
        const secondRun = db.transaction(second);
        await waitFor(
          waitingOnDocuments,
          (count) => count > 0,
          'the second write waiting for the row lock',
        );
        commit();
        return { first: await firstRun, second: await secondRun };
      }

      /** The document's versions and its row, as stored. */
      async function stored(id: number) {
        const versions = await harness.pool.query<{
          version: number;
          kind: string;
          text: string;
          user: boolean;
        }>(
          `SELECT version, kind, text, author_id IS NULL AS user
             FROM app.document_versions WHERE document_id = $1 ORDER BY version`,
          [id],
        );
        const [row] = (
          await harness.pool.query<{
            current: number;
            proposal: string | null;
            base: number | null;
          }>(
            `SELECT current_version AS current, proposal_text AS proposal, proposal_base AS base
               FROM app.documents WHERE id = $1`,
            [id],
          )
        ).rows;
        return {
          versions: versions.rows.map(({ version, kind, text, user }) =>
            [version, kind, text, user ? 'user' : 'agent'].join(' '),
          ),
          ...row,
        };
      }

      /** The user's first edit `Edited.` as version 2. */
      const edited = async (id: number) => {
        await db.transaction(() =>
          documents.saveByUser(
            { id, ...userRead, version: 1 },
            { text: 'Edited.', expectedVersion: 1 },
          ),
        );
      };

      /** The user's first edit, then an agent's write `P.` as the proposal on base 2. */
      const proposed = async (id: number) => {
        await edited(id);
        const before = await read(id);
        await db.transaction(() =>
          documents.writeByAgent(before, append('P.'), root),
        );
      };

      const cases: readonly {
        readonly case: string;
        readonly setup: (id: number) => Promise<void>;
        readonly run: (
          id: number,
        ) => Promise<{ first: unknown; second: unknown }>;
        /** The repeat of a refused agent's write, on a fresh read. */
        readonly retry?: (id: number) => Promise<unknown>;
        readonly outcomes: readonly unknown[];
        readonly expected: Awaited<ReturnType<typeof stored>>;
      }[] = [
        {
          case: 'two agents write before the first edit (DC-4): the second is stale, its repeat is version 3',
          setup: async () => {},
          run: async (id) => {
            const [one, two] = [await read(id), await read(id)];
            return race(
              () => documents.writeByAgent(one, append('A.'), root),
              () => documents.writeByAgent(two, append('B.'), root),
            );
          },
          retry: async (id) =>
            documents.writeByAgent(await read(id), append('B.'), root),
          outcomes: ['written', 'stale', 'written'],
          expected: {
            versions: [
              '1 created Intro. agent',
              '2 changed Intro.\n\nA. agent',
              '3 changed Intro.\n\nA.\n\nB. agent',
            ],
            current: 3,
            proposal: null,
            base: null,
          },
        },
        {
          case: 'two agents write into the proposal (DC-4): the second is stale, its repeat extends the proposal',
          setup: edited,
          run: async (id) => {
            const [one, two] = [await read(id), await read(id)];
            return race(
              () => documents.writeByAgent(one, append('A.'), root),
              () => documents.writeByAgent(two, append('B.'), root),
            );
          },
          retry: async (id) =>
            documents.writeByAgent(await read(id), append('B.'), root),
          outcomes: ['proposed', 'stale', 'proposed'],
          expected: {
            versions: ['1 created Intro. agent', '2 changed Edited. user'],
            current: 2,
            proposal: 'Edited.\n\nA.\n\nB.',
            base: 2,
          },
        },
        {
          case: 'the user saves while an agent writes from a read before the first edit (KD-2): stale, the repeat is a proposal',
          setup: async () => {},
          run: async (id) => {
            const before = await read(id);
            return race(
              () =>
                documents.saveByUser(
                  { id, ...userRead, version: 1 },
                  { text: 'Edited.', expectedVersion: 1 },
                ),
              () => documents.writeByAgent(before, append('B.'), root),
            );
          },
          retry: async (id) =>
            documents.writeByAgent(await read(id), append('B.'), root),
          outcomes: ['written', 'stale', 'proposed'],
          expected: {
            versions: ['1 created Intro. agent', '2 changed Edited. user'],
            current: 2,
            proposal: 'Edited.\n\nB.',
            base: 2,
          },
        },
        {
          case: 'two saves from one version (KD-4): the second is a version conflict',
          setup: async () => {},
          run: (id) =>
            race(
              () =>
                documents.saveByUser(
                  { id, ...userRead, version: 1 },
                  { text: 'One.', expectedVersion: 1 },
                ),
              () =>
                documents.saveByUser(
                  { id, ...userRead, version: 1 },
                  { text: 'Two.', expectedVersion: 1 },
                ),
            ),
          outcomes: ['written', 'changed'],
          expected: {
            versions: ['1 created Intro. agent', '2 changed One. user'],
            current: 2,
            proposal: null,
            base: null,
          },
        },
        {
          case: 'a reject racing an accept (DC-5): the accept writes version 3, the reject finds no proposal',
          setup: proposed,
          run: async (id) => {
            const expectedProposalAt = await proposalAt(id);
            return race(
              () =>
                documents.acceptByUser(
                  { id, ...userRead, version: 2 },
                  { expectedVersion: 2, expectedProposalAt },
                ),
              () =>
                documents.rejectByUser(
                  { id, ...userRead, version: 2 },
                  { expectedProposalAt },
                ),
            );
          },
          outcomes: ['written', 'no_proposal'],
          expected: {
            versions: [
              '1 created Intro. agent',
              '2 changed Edited. user',
              '3 accepted Edited.\n\nP. agent',
            ],
            current: 3,
            proposal: null,
            base: null,
          },
        },
        {
          case: 'an accept racing a reject (DC-5): the reject empties the proposal, the accept finds none and writes nothing',
          setup: proposed,
          run: async (id) => {
            const expectedProposalAt = await proposalAt(id);
            return race(
              () =>
                documents.rejectByUser(
                  { id, ...userRead, version: 2 },
                  { expectedProposalAt },
                ),
              () =>
                documents.acceptByUser(
                  { id, ...userRead, version: 2 },
                  { expectedVersion: 2, expectedProposalAt },
                ),
            );
          },
          outcomes: ['rejected', 'no_proposal'],
          expected: {
            versions: ['1 created Intro. agent', '2 changed Edited. user'],
            current: 2,
            proposal: null,
            base: null,
          },
        },
      ];

      for (const row of cases) {
        const { id } = await created();
        await row.setup(id);
        const { first, second } = await row.run(id);
        const repeated = row.retry === undefined ? [] : [await row.retry(id)];
        expect({
          case: row.case,
          outcomes: [first, second, ...repeated].map(
            (outcome) => (outcome as { kind: string }).kind,
          ),
          stored: await stored(id),
        }).toEqual({
          case: row.case,
          outcomes: row.outcomes,
          stored: row.expected,
        });
      }
    },
    TEST_TIMEOUT_MS,
  );

  // INT-2 -------------------------------------------------------------------------------------------------------------
  // AC: AC-01.1, AC-01.3 "saved — a new version", AC-02.1 .. AC-02.3 "after the first edit the agent's change is a proposal, the
  //   saved text stays", AC-02.4 "the mention snapshot and the export get the saved text", AC-03.3 "accepted — a version by the
  //   agent", AC-03.4 "rejected — no version", AC-04.1 .. AC-04.3 "versions newest first, a revert is a new version", AC-05.1
  //   "a version conflict changes nothing". DC-2, DC-3, DC-5 .. DC-9, Invariant 5; history import "one version created".
  // Business constraints: data integrity of the saved text and its versions; the order of refusals (409 version before 404
  //   proposal, the fix round); one `documents` signal per committed operation, none for a refusal.
  // Catches: (1) a chat agent's document that reads as being written, or without its version 1 by the chat agent; (2) an agent's
  //   write after the user's save that changes the saved text, or an answer without the document line; (3) the proposal's text
  //   in a mention snapshot, an export or an import; (4) a save or revert that drops the proposal or does not mark `afterSave`; (5)
  //   an accept by the user instead of the agent, an accept from a stale version that answers 404 or writes; (6) a revert of the
  //   current or a missing version that writes; (7) a refusal that signals, or an operation that does not.
  it(
    'INT-2 AC-01.1, AC-02.1 .. AC-02.4, AC-03.3, AC-03.4, AC-04.1 .. AC-04.3, AC-05.1, DC-2, DC-3, DC-5 .. DC-9: the chat agent and the user edit one document through versions and one proposal; foreign readers get the saved text',
    async () => {
      const session = await user();
      const api = chatApi(harness.app, session);
      const run = randomUUID().slice(0, 8);
      const { threadId } = await turn(api, undefined, `DC2 create ${run}`, [
        {
          tool: NOTEPAD_CREATE_TOOL,
          args: {
            title: 'DC2 Plan',
            description: 'DC2 plan',
            text: 'DC2 intro.',
          },
        },
      ]);
      const [listed] = await documentsOf(api, threadId);
      if (listed === undefined)
        throw new Error('the chat agent wrote no document');
      expect(listed).toMatchObject({
        agentId: threadId,
        version: 1,
        writing: false,
        proposal: null,
      });
      const chatWriter = listed.writer;
      expect(chatWriter).not.toBeNull();
      const doc = documentRoutes(api, listed.id);
      const stream = await openStream(harness.app, session);
      streams.push(stream);
      await stream.next('ready');

      // The user's first edit, then the agent's write is a proposal (DC-3)
      expect(
        await expectBody(doc.save('DC2 saved.', 1), 200, DocumentSchema),
      ).toMatchObject({ version: 2, writer: null, text: 'DC2 saved.' });
      const appended = await turn(api, threadId, `DC2 append ${run}`, [
        {
          tool: NOTEPAD_APPEND_TOOL,
          args: { document: listed.id, text: 'DC2 tail.' },
        },
      ]);
      const [answer] = toolResultsOf(appended.view, NOTEPAD_APPEND_TOOL);
      expect(answer?.text?.split('\n')[0]).toBe(
        documentLine({ id: listed.id, title: 'DC2 Plan' }),
      );
      expect(answer?.text).toContain('waits in its proposal');
      expect(await doc.get()).toMatchObject({
        version: 2,
        text: 'DC2 saved.',
        proposalText: 'DC2 saved.\n\nDC2 tail.',
        proposal: { writer: chatWriter, afterSave: false },
        readOnly: false,
      });

      // Foreign readers: a mention snapshot, the export and its import get the saved text only (AC-02.4)
      const mentioned = replies.on('[dc2-mention]', {
        text: 'DC2 mention read.',
      });
      const { id: other } = await api.createThread();
      const mention: MentionRef = {
        kind: 'document',
        id: String(listed.id),
        threadId,
      };
      await expectBody(
        api.raw('post', `/threads/${other}/messages`, {
          text: '[dc2-mention] what does it say?',
          sendKey: randomUUID(),
          mentions: [mention],
        }),
        202,
        SendMessageResponseSchema,
      );
      await untilAnswered(api, other, 'DC2 mention read.');
      const snapshot = (mentioned.calls[0]?.messages ?? [])
        .flatMap((message) =>
          message.role === 'user' ? [userText(message.content)] : [],
        )
        .join('\n');
      expect(snapshot).toContain('DC2 saved.');
      expect(snapshot).not.toContain('DC2 tail.');
      const exported = await api.raw('get', `/threads/${threadId}/export`);
      expect(exported.status).toBe(200);
      const file = JSON.parse(exported.text) as {
        documents: { title: string; text: string }[];
      };
      expect(file.documents.map(({ title, text }) => [title, text])).toEqual([
        ['DC2 Plan', 'DC2 saved.'],
      ]);
      const imported = await expectBody(
        apiRequest(harness.app, session, 'post', '/threads/import')
          .field('titleSuffix', '(import)')
          .attach('file', Buffer.from(exported.text), {
            filename: 'conversation.json',
            contentType: 'application/json',
          }),
        201,
        ThreadSummarySchema,
      );
      const [copy] = await documentsOf(api, imported.id);
      if (copy === undefined) throw new Error('the import has no document');
      const copyRoutes = documentRoutes(api, copy.id);
      expect(await copyRoutes.get()).toMatchObject({
        version: 1,
        text: 'DC2 saved.',
        proposalText: null,
      });
      expect(
        (await copyRoutes.versions()).versions.map(({ version, kind }) => [
          version,
          kind,
        ]),
      ).toEqual([[1, 'created']]);

      // The user's operations in order: each refusal writes nothing, the version check goes before the proposal's
      const operations: readonly {
        readonly step: string;
        readonly call: () => ReturnType<ChatApi['raw']>;
        readonly status: number;
        readonly errorCode?: string;
        readonly document?: Record<string, unknown>;
      }[] = [
        {
          step: 'save from a stale version (AC-05.1, DC-7)',
          call: () => doc.save('DC2 lost.', 1),
          status: 409,
          errorCode: 'DOCUMENT_VERSION_CONFLICT',
        },
        {
          step: 'save again: the proposal stays, made before the save (DC-8)',
          call: () => doc.save('DC2 saved twice.', 2),
          status: 200,
          document: {
            version: 3,
            text: 'DC2 saved twice.',
            proposalText: 'DC2 saved.\n\nDC2 tail.',
            proposal: { afterSave: true },
          },
        },
        {
          step: 'accept from a stale version (DC-7)',
          call: () => doc.accept(2),
          status: 409,
          errorCode: 'DOCUMENT_VERSION_CONFLICT',
        },
        {
          step: 'accept: a version by the agent that wrote the proposal (AC-03.3)',
          call: () => doc.accept(3),
          status: 200,
          document: {
            version: 4,
            writer: chatWriter,
            person: PERSON,
            text: 'DC2 saved.\n\nDC2 tail.',
            proposalText: null,
            proposal: null,
          },
        },
        {
          step: 'accept without a proposal (DC-5)',
          call: () => doc.accept(4),
          status: 404,
          errorCode: 'PROPOSAL_NOT_FOUND',
        },
        {
          step: 'accept from a stale version without a proposal: the version check first',
          call: () => doc.accept(3),
          status: 409,
          errorCode: 'DOCUMENT_VERSION_CONFLICT',
        },
        {
          step: 'reject without a proposal (DC-5)',
          call: () => doc.reject(),
          status: 404,
          errorCode: 'PROPOSAL_NOT_FOUND',
        },
        {
          step: 'revert the current version (DC-6)',
          call: () => doc.revert(4, 4),
          status: 400,
          errorCode: 'VALIDATION_FAILED',
        },
        {
          step: 'revert a version the document never had (DC-6)',
          call: () => doc.revert(99, 4),
          status: 400,
          errorCode: 'VALIDATION_FAILED',
        },
        {
          step: 'revert from a stale version (DC-7)',
          call: () => doc.revert(1, 3),
          status: 409,
          errorCode: 'DOCUMENT_VERSION_CONFLICT',
        },
        {
          step: 'revert version 1: a new version with its text (AC-04.3)',
          call: () => doc.revert(1, 4),
          status: 200,
          document: { version: 5, writer: null, text: 'DC2 intro.' },
        },
      ];
      for (const operation of operations) {
        const response = await operation.call();
        expect({ step: operation.step, status: response.status }).toEqual({
          step: operation.step,
          status: operation.status,
        });
        if (operation.errorCode !== undefined)
          expect({
            step: operation.step,
            errorCode: (await expectError(response, operation.status))
              .errorCode,
          }).toEqual({ step: operation.step, errorCode: operation.errorCode });
        if (operation.document !== undefined)
          expect(DocumentSchema.parse(response.body)).toMatchObject(
            operation.document,
          );
      }

      // A second proposal, rejected: no version, the saved text stays (AC-03.4)
      await turn(api, threadId, `DC2 append again ${run}`, [
        {
          tool: NOTEPAD_APPEND_TOOL,
          args: { document: listed.id, text: 'DC2 second tail.' },
        },
      ]);
      expect(await expectBody(doc.reject(), 200, DocumentSchema)).toMatchObject(
        {
          version: 5,
          text: 'DC2 intro.',
          proposalText: null,
          proposal: null,
        },
      );

      // The versions, newest first (AC-04.1, AC-04.2); one version with its text; a missing number is 404
      expect(await versionRows(doc)).toEqual([
        [5, 'reverted', null, PERSON, 1],
        [4, 'accepted', chatWriter, PERSON, null],
        [3, 'changed', null, PERSON, null],
        [2, 'changed', null, PERSON, null],
        [1, 'created', chatWriter, null, null],
      ]);
      expect(await doc.version(1)).toMatchObject({
        kind: 'created',
        text: 'DC2 intro.',
      });
      expect(
        (
          await expectError(
            await api.raw('get', `${doc.path}/versions/99`),
            404,
          )
        ).errorCode,
      ).toBe('DOCUMENT_NOT_FOUND');

      // One signal per committed operation: two saves, the accept, the revert and the reject (DC-2, Invariant 5)
      await stream.until(
        (events) => documentSignals(events, threadId) >= 5,
        'five documents signals',
      );
      expect(documentSignals(stream.events, threadId)).toBe(5);
    },
    TEST_TIMEOUT_MS,
  );

  // INT-3 -------------------------------------------------------------------------------------------------------------
  // AC: AC-01.5, AC-04.4 "another user reaches neither the document nor its versions". DC-1, AC-01.4 "a training, a replay and
  //   a test run are read only: 409 on the four writing routes". trainer-continue KD-1: a trainer's conversation is read only
  //   while it takes no message (its closing reason); a test run's trainer, the chat's sub-agent, never takes one.
  // Business constraints: isolation between users; security of the writing routes.
  // Catches: (1) a document route that answers another user's request or changes the document; (2) a read-only rule that
  //   differs from the conversation view's (a working training or a test run that writes); (3) a read-only refusal that
  //   still writes.
  it(
    'INT-3 AC-01.4, AC-01.5, AC-04.4, DC-1: another user gets 404 on every document route and changes nothing; a working training and a test run are read only',
    async () => {
      const api = chatApi(harness.app, await user());
      const stranger = chatApi(harness.app, await user());
      const { threadId } = await turn(api, undefined, `DC3 ${randomUUID()}`, [
        {
          tool: NOTEPAD_CREATE_TOOL,
          args: { title: 'DC3 doc', description: 'DC3', text: 'DC3 text.' },
        },
      ]);
      const [listed] = await documentsOf(api, threadId);
      if (listed === undefined) throw new Error('no document');
      const doc = documentRoutes(api, listed.id);

      const foreign: readonly {
        readonly method: Method;
        readonly path: string;
        readonly body?: object;
      }[] = [
        { method: 'get', path: doc.path },
        {
          method: 'put',
          path: doc.path,
          body: { text: 'DC3 hijacked.', expectedVersion: 1 },
        },
        { method: 'get', path: `${doc.path}/versions` },
        { method: 'get', path: `${doc.path}/versions/1` },
        {
          method: 'post',
          path: `${doc.path}/revert`,
          body: { version: 1, expectedVersion: 1 },
        },
        {
          method: 'post',
          path: `${doc.path}/proposal/accept`,
          body: { expectedVersion: 1, expectedProposalAt: NO_PROPOSAL },
        },
        {
          method: 'post',
          path: `${doc.path}/proposal/reject`,
          body: { expectedProposalAt: NO_PROPOSAL },
        },
      ];
      for (const route of foreign) {
        const label = `${route.method} ${route.path}`;
        const response = await stranger.raw(
          route.method,
          route.path,
          route.body,
        );
        expect({
          route: label,
          errorCode: (await expectError(response, 404)).errorCode,
        }).toEqual({ route: label, errorCode: 'DOCUMENT_NOT_FOUND' });
      }
      expect(await versionRows(doc)).toEqual([
        [1, 'created', listed.writer, null, null],
      ]);

      // The trainings row of the conversation decides (the rule of the conversation view's `training`)
      const setTraining = (training: {
        description: string | null;
        capUsd: number;
      }) =>
        harness.pool.query(
          `INSERT INTO app.trainings (id, cap_usd, description)
           VALUES ($1, $2, $3)
           ON CONFLICT (id) DO UPDATE SET cap_usd = EXCLUDED.cap_usd, description = EXCLUDED.description`,
          [threadId, training.capUsd, training.description],
        );
      const writes = (version: number) => [
        () => doc.save('DC3 refused.', version),
        () => doc.revert(1, version),
        () => doc.accept(version),
        () => doc.reject(),
      ];
      const rows: readonly {
        readonly case: string;
        readonly training: { description: string | null; capUsd: number };
        readonly readOnly: boolean;
      }[] = [
        {
          // The root waits, unfinished: the training is working
          case: 'a working training',
          training: { description: null, capUsd: 1 },
          readOnly: true,
        },
        {
          // The trainer of a test run is the chat's sub-agent and takes no message: its conversation is read only
          case: 'a test run',
          training: { description: 'DC3 test run', capUsd: 1000 },
          readOnly: true,
        },
      ];
      for (const row of rows) {
        await setTraining(row.training);
        const before = await doc.get();
        expect({ case: row.case, readOnly: before.readOnly }).toEqual({
          case: row.case,
          readOnly: row.readOnly,
        });
        if (row.readOnly) {
          for (const write of writes(before.version))
            expect({
              case: row.case,
              errorCode: (await expectError(write(), 409)).errorCode,
            }).toEqual({ case: row.case, errorCode: 'DOCUMENT_READ_ONLY' });
          expect((await doc.get()).version).toBe(before.version);
        } else {
          expect(
            await expectBody(
              doc.save('DC3 written.', before.version),
              200,
              DocumentSchema,
            ),
          ).toMatchObject({
            version: before.version + 1,
            text: 'DC3 written.',
          });
        }
      }
    },
    TEST_TIMEOUT_MS,
  );

  // INT-4 -------------------------------------------------------------------------------------------------------------
  // AC: AC-06.2 "the chat agent reads and changes the report of a deep agent of its conversation". AC-06.3 "a document of another
  //   conversation of the same user is no document; past documents are the deep agent's only". AC-02.5, Flow 4 "a continued
  //   run whose report the user edited refines it by a proposal and ends with the report, without the report reminder".
  // Business constraints: isolation of the notepad's scope (KD-6, from the caller, never the arguments); the run's end rule.
  // Catches: (1) a chat agent whose notepad is its own conversation only (the report not found) or the user's every document
  //   (the other conversation's report found, as `notepad_past` of a deep agent would); (2) a chat agent's write recorded under the
  //   deep agent; (3) a continued run whose refinement changes the saved text, or that is not counted as the report (the reminder
  //   makes the double write a second report document).
  it(
    "INT-4 AC-02.5, AC-06.2, AC-06.3: the chat agent's notepad is its conversation's tree; a continued deep agent refines the edited report by a proposal and ends without a reminder",
    async () => {
      const session = await user();
      const api = chatApi(harness.app, session);
      const record = await createRecord(
        harness.app,
        session,
        deepAgentBody(recordName('DC4 deep'), DEFAULT_MODEL),
      );
      /** One completed run of the record from a new conversation; its report document. */
      const deepRun = async (report: string) => {
        const question = `${report} ${randomUUID().slice(0, 8)}`;
        harness.model.script({ task: briefTask(question) }, [{ text: report }]);
        const started = await startDeepAgentInChat(harness.model, api, {
          record,
          question,
          chatTask: `Start: ${question}`,
        });
        await untilAgentStatus(
          api,
          started.threadId,
          started.deepAgentId,
          'completed',
        );
        const [document] = await waitFor(
          () => documentsOf(api, started.threadId),
          (documents) => documents.length === 1,
          `the report of ${started.deepAgentId}`,
        );
        if (document === undefined) throw new Error('no report');
        return { ...started, document };
      };
      const first = await deepRun('DC4 first report.');
      const second = await deepRun('DC4 second report.');
      const deepWriter = second.document.writer;

      const checked = await turn(
        api,
        second.threadId,
        `DC4 check ${randomUUID()}`,
        [
          { tool: NOTEPAD_LIST_TOOL, args: {} },
          { tool: NOTEPAD_READ_TOOL, args: { document: first.document.id } },
          {
            tool: NOTEPAD_APPEND_TOOL,
            args: { document: second.document.id, text: 'Checked.' },
          },
        ],
      );
      const results = (tool: string) =>
        toolResultsOf(checked.view, tool).map(({ outcome, text }) => ({
          outcome,
          text,
        }));
      expect(
        results(NOTEPAD_LIST_TOOL).map(({ text }) =>
          (text ?? '').split('\n').map((line) => line.split(' ')[0]),
        ),
      ).toEqual([[`${second.document.id}.`]]);
      expect(results(NOTEPAD_READ_TOOL)).toEqual([
        {
          outcome: 'refused',
          text: `There is no document ${first.document.id}; call notepad_list to see the documents and their numbers.`,
        },
      ]);
      expect(
        results(NOTEPAD_APPEND_TOOL).map(({ outcome }) => outcome),
      ).toEqual(['success']);
      const report = documentRoutes(api, second.document.id);
      const afterChat = await report.get();
      expect(afterChat).toMatchObject({
        version: 2,
        text: 'DC4 second report.\n\nChecked.',
        proposal: null,
        writing: false,
      });
      expect(afterChat.writer).not.toBe(deepWriter);

      // The user edits the report, then continues the run: its refinement is a proposal, the run ends with the report
      await expectBody(
        report.save('DC4 edited report.', 2),
        200,
        DocumentSchema,
      );
      const refine = `DC4 refine ${randomUUID()}`;
      harness.model.script(
        { task: refine },
        [
          {
            calls: [
              {
                tool: NOTEPAD_APPEND_TOOL,
                args: { document: second.document.id, text: 'Refined.' },
              },
            ],
          },
        ],
        { thereafter: { text: 'DC4 refined.' } },
      );
      await api.sendToAgent(second.deepAgentId, refine);
      await waitFor(
        () => api.agentPage(second.deepAgentId),
        (page) =>
          page.entries.some(
            (entry) =>
              entry.kind === 'model_answer' &&
              entry.content.text === 'DC4 refined.',
          ),
        'the refined answer',
      );
      await untilAgentStatus(
        api,
        second.threadId,
        second.deepAgentId,
        'completed',
      );
      expect(
        (await documentsOf(api, second.threadId)).map(({ id }) => id),
      ).toEqual([second.document.id]);
      expect(await report.get()).toMatchObject({
        version: 3,
        text: 'DC4 edited report.',
        proposalText: 'DC4 edited report.\n\nRefined.',
        proposal: { writer: deepWriter, afterSave: false },
      });
    },
    TEST_TIMEOUT_MS,
  );
});
