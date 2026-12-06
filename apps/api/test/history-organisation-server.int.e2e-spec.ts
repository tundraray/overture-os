// history-organisation / server - API integration (real AppModule + real Postgres, workers on, scripted model)
// Design Doc: docs/features/history-organisation/design-server.md, KD-1 .. KD-7, Contract Definitions, DC-1 .. DC-18.
// PRD: docs/features/history-organisation/prd.md FR-01 .. FR-04, FR-14, NFR-01.
// Test type: Integration, run by `pnpm --filter api test:e2e` (never in the default `vitest run`).
// Run only against a test database (DATABASE_URL): this config migrates it on load.
//
// Harness as in `composer-context-server.int.e2e-spec.ts`: `createTestApp({ workers: true })`, unique employees per test, no
// sleeps (synchronise on rows). The main chat answers by a marker its employee's message contains (`support/chat-replies.ts`); a
// subagent answers by its task. The second employee of the isolation test is the super administrator: his rights give no bypass.
//
// Budget (part server): Integration 5, E2E 0; part read-marks: the isolation rows in INT-2 and INT-6.
//
// Proven elsewhere and not repeated here:
// - unit `section-order.spec.ts`: the order rule of `PUT /sections/order` (listed first, the rest after, unknown ids skipped).
// - unit `thread-cursor.spec.ts`: the cursor codec and its uuid check (here one row each proves the routes answer 400, not 500).
// - unit `import-file.spec.ts`: every `IMPORT_INVALID` reason of the parse (repeated call records, a stored call column, deep
//   JSON), the linear file id rewrite, the report document rewrite, the dropped schedule, plan, subagent tasks and reasoning, the
//   imported title; `export-file.spec.ts`: the export limit in base64. Here one row of each kind proves the route applies them
//   before anything is written.
// - `create-and-test-fork.int.e2e-spec.ts`: an inherited open call closes interrupted (the tail the import shares with a fork).
// - not automated: AC-02.2 with the archive set while a step is in flight and AC-03.4 (an export during a turn) — both read only
//   committed rows and need no ordering the harness can force without a latch on a step the test does not own; AC-02.3 (a
//   schedule's message, the same send as the employee's); AC-02.4 and the awaiting count of DC-8 (a decision card needs an MCP
//   fixture; the count reads the same roots as the agent list asserted here); AC-04.5, AC-04.6 (permissions, decisions,
//   schedules and tracker links are no entries of the file, so the import has nothing to carry); AC-03.5 (a 25 MB conversation).

import { randomUUID } from 'node:crypto';
import {
  ArchiveResponseSchema,
  type ConversationView,
  ConversationSearchResponseSchema,
  FileSummarySchema,
  NOTEPAD_CREATE_TOOL,
  SectionSchema,
  SendMessageResponseSchema,
  START_AGENT_TOOL,
  ThreadOutlineResponseSchema,
  ThreadSummarySchema,
} from '@overture-os/contracts';
import { inputLines, modelError } from '@overture-os/agents/testing';
import { waitFor } from '@overture-os/db/testing';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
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
import { BUILTIN, pointBuiltinsAt } from './support/library';
import {
  apiRequest,
  createEmployee,
  seedSuperAdmin,
  type Session,
} from './support/session';

/** Bound of one test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 240_000;
/** The model of the file's built-in records: the chat and its subagent run on it. */
const DEFAULT_MODEL = runModel('claude-haiku-5-5');
/** A position after every conversation: the page after it holds the whole dates list. */
const FAR_CURSOR = Buffer.from(
  JSON.stringify({
    u: Date.UTC(2100, 0, 1),
    i: 'ffffffff-ffff-4fff-bfff-ffffffffffff',
  }),
).toString('base64url');
/** A cursor whose row id is not a uuid: the database would refuse it (500) if the route let it through. */
const NON_UUID_CURSOR = Buffer.from(
  JSON.stringify({ u: Date.UTC(2026, 0, 1), i: 'not-a-uuid' }),
).toString('base64url');

/** The export file as the tests read it (DD «Файл выгрузки»). */
interface ExportFile {
  format: string;
  title: string | null;
  entries: {
    seq: number;
    kind: string;
    content: Record<string, unknown>;
    createdAt: string;
  }[];
  toolResults: { callId: string; value: unknown; text: string }[];
  documents: {
    id: number;
    title: string;
    description: string;
    text: string;
    report: boolean;
    createdAt: string;
    updatedAt: string;
  }[];
  files: {
    id: string;
    name: string;
    mediaType: string;
    kind: string;
    size: number;
    savedByAgent: boolean;
    createdAt: string;
    data: string;
  }[];
}

const NoBodySchema = z.unknown();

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

/** A send with the employee's uploaded files. */
function sendFiles(
  api: ChatApi,
  threadId: string,
  text: string,
  files: readonly string[],
) {
  return expectBody(
    api.raw('post', `/threads/${threadId}/messages`, {
      text,
      sendKey: randomUUID(),
      files,
    }),
    202,
    SendMessageResponseSchema,
  );
}

/** `POST /files`: a conversation file of the employee. */
function upload(session: Session, name: string, bytes: Buffer) {
  return expectBody(
    apiRequest(harness.app, session, 'post', '/files').attach('file', bytes, {
      filename: name,
      contentType: 'text/plain',
    }),
    201,
    FileSummarySchema,
  );
}

/** `POST /threads/import` with the file's text (or bytes) and the title mark; the field goes first, as the web sends it. */
function importRequest(
  session: Session,
  file: string | Buffer,
  titleSuffix = '(import)',
): Promise<Response> {
  return apiRequest(harness.app, session, 'post', '/threads/import')
    .field('titleSuffix', titleSuffix)
    .attach('file', typeof file === 'string' ? Buffer.from(file) : file, {
      filename: 'conversation.json',
      contentType: 'application/json',
    });
}

/** The export file of the conversation as its owner gets it. */
async function exportText(api: ChatApi, threadId: string): Promise<string> {
  const answer = await api.raw('get', `/threads/${threadId}/export`);
  if (answer.status !== 200)
    throw new Error(
      `Export answered ${answer.status}: ${JSON.stringify(answer.body)}`,
    );
  return answer.text;
}

/** A file's bytes as the download route gives them. */
async function download(
  session: Session,
  threadId: string,
  fileId: string,
): Promise<{ status: number; bytes: Buffer }> {
  const answer = await apiRequest(
    harness.app,
    session,
    'get',
    `/threads/${threadId}/files/${fileId}`,
  )
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
  return { status: answer.status, bytes: answer.body as Buffer };
}

function sectionsOf(api: ChatApi) {
  return {
    create: (name: string) =>
      expectBody(api.raw('post', '/sections', { name }), 201, SectionSchema),
    order: async (sectionIds: readonly string[]) => {
      await expectBody(
        api.raw('put', '/sections/order', { sectionIds }),
        204,
        NoBodySchema,
      );
    },
    remove: async (sectionId: string) => {
      await expectBody(
        api.raw('delete', `/sections/${sectionId}`),
        204,
        NoBodySchema,
      );
    },
  };
}

async function place(
  api: ChatApi,
  threadId: string,
  body:
    | { place: 'pinned' }
    | { place: 'dates' }
    | { place: 'section'; sectionId: string },
): Promise<void> {
  await expectBody(
    api.raw('put', `/threads/${threadId}/place`, body),
    204,
    NoBodySchema,
  );
}

async function archive(
  api: ChatApi,
  threadId: string,
  archived: boolean,
): Promise<void> {
  await expectBody(
    api.raw('put', `/threads/${threadId}/archived`, { archived }),
    204,
    NoBodySchema,
  );
}

function archivePage(api: ChatApi, cursor?: string) {
  return expectBody(
    api.raw(
      'get',
      `/archive${cursor === undefined ? '' : `?cursor=${cursor}`}`,
    ),
    200,
    ArchiveResponseSchema,
  );
}

function search(api: ChatApi, q: string, archived: boolean) {
  const query = new URLSearchParams({ q });
  if (archived) query.set('archived', 'true');
  return expectBody(
    api.raw('get', `/search?${query.toString()}`),
    200,
    ConversationSearchResponseSchema,
  );
}

function outline(api: ChatApi, threadId: string) {
  return expectBody(
    api.raw('get', `/threads/${threadId}/outline`),
    200,
    ThreadOutlineResponseSchema,
  );
}

/** The ids of a list page by group: dates, pinned, and each section with its conversations. */
async function layout(api: ChatApi, cursor?: string) {
  const page = await api.listThreads(cursor);
  return {
    pinned: page.pinned?.map(({ id }) => id) ?? null,
    sections:
      page.sections?.map(({ id, threads }) => [
        id,
        threads.map((thread) => thread.id),
      ]) ?? null,
    dates: page.threads.map(({ id }) => id),
  };
}

let harness: TestApp;

describe('history-organisation / server - integration (real AppModule + real Postgres, scripted model)', () => {
  let admin: Session;
  let roleId: string | undefined;
  /** Every user the file made: deleted in `afterAll`, their conversations, sections and files by cascade. */
  const users: string[] = [];
  let restoreBuiltins: (() => Promise<void>) | undefined;
  let restoreModels: (() => Promise<void>) | undefined;
  let employee: () => Promise<Session>;
  let replies: ReturnType<typeof chatReplies>;

  /** A new conversation from its first message `[marker] …`, answered `answer`, under `title`. */
  async function conversation(
    api: ChatApi,
    marker: string,
    title: string,
    answer = `${title} answered.`,
  ): Promise<string> {
    replies.on(marker, { text: answer });
    const { id } = await api.createThread();
    await api.send(id, `${marker} start ${title}`);
    await untilAnswered(api, id, answer);
    await api.renameThread(id, title);
    return id;
  }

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
      name: 'history-organisation',
      models: [DEFAULT_MODEL],
      servers: [],
    });
    roleId = role.id;
    await role.add(admin);
    employee = async () => {
      const session = await createEmployee(harness.app, admin);
      users.push(session.id);
      await role.add(session);
      return session;
    };
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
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
  // AC: AC-01.1 "pinned and a section with its conversations are where he left them on another device". AC-01.2 "one place at a
  //   time". AC-01.3 "a deleted section puts its conversations into the dates groups, none deleted or archived". AC-02.1
  //   "archived — out of the list; returned — back in its section, or in the dates groups once the section is gone". DC-1, DC-3,
  //   DC-4, DC-5; the cursor uuid fix.
  // Business constraints: data integrity of the list (KD-1 one place by the table check, the section key set null on delete).
  // Catches: (1) a pinned, sectioned or archived conversation on a dates page, with or without a cursor; (2) `pinned` or
  //   `sections` sent with a cursor, or missing without one; (3) pinned not last-pinned first, sections not in the stored order,
  //   an empty section dropped; (4) pinning that keeps the section, or a section that keeps the pin; (5) archiving that changes
  //   the place, a restore that loses the section, a deleted section that leaves the archived conversation pointing at it;
  //   (6) the archive not ordered by the archive time; (7) a cursor with a non-uuid row id reaching the database (500).
  it(
    'INT-1 AC-01.1, AC-01.2, AC-01.3, AC-02.1, DC-1, DC-3, DC-4, DC-5: the list holds each conversation in one place, the archive keeps the place to return to, a deleted section sends its conversations to the dates groups',
    async () => {
      const api = chatApi(harness.app, await employee());
      const sections = sectionsOf(api);
      const [c1, c2, c3, c4, c5] = [
        await conversation(api, '[ho1-1]', 'HO1 one'),
        await conversation(api, '[ho1-2]', 'HO1 two'),
        await conversation(api, '[ho1-3]', 'HO1 three'),
        await conversation(api, '[ho1-4]', 'HO1 four'),
        await conversation(api, '[ho1-5]', 'HO1 five'),
      ];
      const work = await sections.create('HO1 Work');
      const home = await sections.create('HO1 Home');
      const empty = await sections.create('  HO1 Empty  ');
      expect(empty.name).toBe('HO1 Empty');
      await sections.order([randomUUID(), empty.id, work.id]);

      await place(api, c1, { place: 'pinned' });
      await place(api, c2, { place: 'pinned' });
      await place(api, c3, { place: 'section', sectionId: work.id });
      await place(api, c4, { place: 'section', sectionId: work.id });
      // One place at a time: a pinned one into a section is unpinned, a sectioned one pinned leaves its section.
      await place(api, c1, { place: 'section', sectionId: home.id });
      await place(api, c3, { place: 'pinned' });
      expect(await layout(api)).toEqual({
        pinned: [c3, c2],
        sections: [
          [empty.id, []],
          [work.id, [c4]],
          [home.id, [c1]],
        ],
        dates: [c5],
      });
      expect(await api.getThread(c1)).toMatchObject({
        pinned: false,
        sectionId: home.id,
        archivedAt: null,
      });

      // The archive takes c4 out of its section and keeps the place; c5 archived later stands first.
      await archive(api, c4, true);
      await archive(api, c5, true);
      const archived4 = await api.getThread(c4);
      expect(archived4).toMatchObject({ sectionId: work.id, pinned: false });
      expect(archived4.archivedAt).not.toBeNull();
      expect(
        (await archivePage(api)).threads.map(({ id, sectionId }) => [
          id,
          sectionId,
        ]),
      ).toEqual([
        [c5, null],
        [c4, work.id],
      ]);
      expect(await layout(api)).toEqual({
        pinned: [c3, c2],
        sections: [
          [empty.id, []],
          [work.id, []],
          [home.id, [c1]],
        ],
        dates: [],
      });

      // A restore puts c5 back in the dates groups; the section deleted meanwhile sends c4 there too, still archived until restored.
      await archive(api, c5, false);
      await sections.remove(work.id);
      expect(await api.getThread(c4)).toMatchObject({ sectionId: null });
      expect((await archivePage(api)).threads.map(({ id }) => id)).toEqual([
        c4,
      ]);
      await archive(api, c4, false);
      await sections.remove(home.id);
      expect(await api.getThread(c4)).toMatchObject({
        sectionId: null,
        archivedAt: null,
      });
      const first = await layout(api);
      expect(first).toEqual({
        pinned: [c3, c2],
        sections: [[empty.id, []]],
        dates: expect.arrayContaining([c1, c4, c5]) as string[],
      });
      expect(first.dates).toHaveLength(3);
      expect(await archivePage(api)).toEqual({ threads: [], nextCursor: null });

      // With a cursor: a dates page only, without the pinned ones and without `pinned` and `sections`.
      expect(await layout(api, FAR_CURSOR)).toEqual({
        pinned: null,
        sections: null,
        dates: first.dates,
      });

      for (const path of ['/threads', '/archive']) {
        const answer = await api.raw(
          'get',
          `${path}?cursor=${NON_UUID_CURSOR}`,
        );
        expect({
          path,
          errorCode: (await expectError(answer, 400)).errorCode,
        }).toEqual({ path, errorCode: 'INVALID_CURSOR' });
      }
    },
    TEST_TIMEOUT_MS,
  );

  // INT-2 -------------------------------------------------------------------------------------------------------------
  // AC: NFR-01 "another employee, an administrator included, can neither read nor change the place, the archive, the sections,
  //   the outline or the export of a conversation that is not his: the answer is that of a missing conversation or section, and
  //   nothing changes for the owner". DC-2 "a conversation put into another's or a missing section stays where it was, 404
  //   SECTION_NOT_FOUND". Contract Definitions: an id not in the uuid form answers as a missing one.
  // Business constraints: rights and isolation between users (Security Considerations).
  //   read-marks DC-4, AC-16.3: `PUT /seen`, `PUT /unread` and `POST /title` on another's conversation answer 404 THREAD_NOT_FOUND and
  //   change neither the owner's mark nor the title.
  // Catches: (1) a route of the feature without the owner condition, answering or changing another's conversation or section;
  //   (2) a foreign object answered differently from a missing one (an existence leak); (3) a non-uuid id reaching the database;
  //   (4) `PUT /sections/order` reordering another's sections; (5) a conversation moved into another's section; (6) a read mark
  //   raised or lowered, or a title rebuilt, on another's conversation (the owner's row state or title would change).
  it(
    "INT-2 NFR-01, DC-2: an administrator gets for another employee's conversation and section exactly the answer of a missing one, and the owner's list does not change",
    async () => {
      const a = await employee();
      const apiA = chatApi(harness.app, a);
      const apiAdmin = chatApi(harness.app, admin);
      const thread = await conversation(apiA, '[ho2-a]', 'HO2 owner');
      const sectionsA = sectionsOf(apiA);
      const first = await sectionsA.create('HO2 First');
      const second = await sectionsA.create('HO2 Second');
      await place(apiA, thread, { place: 'section', sectionId: first.id });
      const own = await conversation(apiAdmin, '[ho2-admin]', 'HO2 admin');
      // Read marks (read-marks DC-4, AC-16.3): `thread` is read, so a foreign `/unread` would show it unread again; `unread`
      // keeps its new answer, so a foreign `/seen` would clear it; `untitled` has no hand-set title, so a foreign `/title`
      // would rename it.
      await expectBody(
        apiA.raw('put', `/threads/${thread}/seen`, {}),
        204,
        NoBodySchema,
      );
      const unread = await conversation(apiA, '[ho2-unread]', 'HO2 unread');
      replies.on('[ho2-untitled]', { text: 'HO2 untitled answered.' });
      const { id: untitled } = await apiA.createThread();
      await apiA.send(untitled, '[ho2-untitled] start');
      await untilAnswered(apiA, untitled, 'HO2 untitled answered.');
      // The first title comes in the background; the snapshot waits for it.
      await waitFor(
        () => apiA.getThread(untitled),
        (summary) => summary.title !== null,
        'the first title of the untitled conversation',
      );
      const before = await apiA.listThreads();

      /** Each route with the id it takes: A's conversation, or A's section. */
      type Route = {
        label: string;
        method: Method;
        call: (id: string) => { path: string; body?: object };
        foreign: string;
        code: string;
      };
      const ofThread = (
        label: string,
        method: Method,
        call: Route['call'],
      ): Route => ({
        label,
        method,
        call,
        foreign: thread,
        code: 'THREAD_NOT_FOUND',
      });
      const ofSection = (
        label: string,
        method: Method,
        call: Route['call'],
      ): Route => ({
        label,
        method,
        call,
        foreign: first.id,
        code: 'SECTION_NOT_FOUND',
      });
      const routes: readonly Route[] = [
        ofThread('pin', 'put', (id) => ({
          path: `/threads/${id}/place`,
          body: { place: 'pinned' },
        })),
        ofThread('archive', 'put', (id) => ({
          path: `/threads/${id}/archived`,
          body: { archived: true },
        })),
        ofThread('outline', 'get', (id) => ({
          path: `/threads/${id}/outline`,
        })),
        ofThread('export', 'get', (id) => ({ path: `/threads/${id}/export` })),
        {
          ...ofThread('mark seen', 'put', (id) => ({
            path: `/threads/${id}/seen`,
            body: {},
          })),
          foreign: unread,
        },
        ofThread('mark unread', 'put', (id) => ({
          path: `/threads/${id}/unread`,
        })),
        {
          ...ofThread('new title', 'post', (id) => ({
            path: `/threads/${id}/title`,
          })),
          foreign: untitled,
        },
        ofSection('rename section', 'patch', (id) => ({
          path: `/sections/${id}`,
          body: { name: 'HO2 taken' },
        })),
        ofSection('delete section', 'delete', (id) => ({
          path: `/sections/${id}`,
        })),
        ofSection('own conversation into the section', 'put', (id) => ({
          path: `/threads/${own}/place`,
          body: { place: 'section', sectionId: id },
        })),
      ];
      for (const route of routes) {
        const request = (id: string) => {
          const { path, body } = route.call(id);
          return apiAdmin.raw(route.method, path, body);
        };
        const { label } = route;
        const foreign = await request(route.foreign);
        for (const missing of [randomUUID(), 'not-a-uuid']) {
          const answer = await request(missing);
          expect({
            route: label,
            missing,
            status: foreign.status,
            body: foreign.body as unknown,
          }).toEqual({
            route: label,
            missing,
            status: answer.status,
            body: answer.body as unknown,
          });
        }
        expect({
          route: label,
          errorCode: (await expectError(foreign, 404)).errorCode,
        }).toEqual({ route: label, errorCode: route.code });
      }

      // The order of another's sections is skipped silently; nothing of A shows in the administrator's list or archive.
      await sectionsOf(apiAdmin).order([second.id, first.id]);
      const adminList = await apiAdmin.listThreads();
      expect(adminList.threads.map(({ id }) => id)).toEqual([own]);
      expect(adminList.sections).toEqual([]);
      expect((await archivePage(apiAdmin)).threads).toEqual([]);

      expect(await apiA.listThreads()).toEqual(before);
      // The snapshot holds what each foreign mark or title would have changed.
      const rows = [
        ...before.threads,
        ...(before.sections ?? []).flatMap((section) => section.threads),
      ];
      expect(
        [thread, unread, untitled].map((id) => {
          const row = rows.find((candidate) => candidate.id === id);
          return [row?.state, row?.titleSetByHand];
        }),
      ).toEqual([
        [null, true],
        ['new_answer', true],
        ['new_answer', false],
      ]);
      expect(before.sections?.map(({ id, name }) => ({ id, name }))).toEqual([
        first,
        second,
      ]);
      expect(await apiA.getThread(thread)).toMatchObject({
        pinned: false,
        sectionId: first.id,
        archivedAt: null,
      });
    },
    TEST_TIMEOUT_MS,
  );

  // INT-3 -------------------------------------------------------------------------------------------------------------
  // AC: AC-02.2 "the agent finishes its turn in an archived conversation, the answer is saved, the conversation stays archived".
  //   AC-02.5 "the search finds an archived conversation and shows that it is archived". AC-02.6 "a deleted archived conversation
  //   is in neither the archive nor the search". AC-03.2 "the export holds the subagent's call and its final answer, not its
  //   steps". AC-14.1, AC-14.2 "the outline of an archived conversation, rows in order, no tool calls or subagent steps". DC-6,
  //   DC-7, DC-8, DC-17, DC-18.
  // Business constraints: the archive stops no work (Invariant «Архив не останавливает работу»); data integrity of the export.
  // Catches: (1) an archive condition in the owner check, the send or the agent list (the archived conversation refusing a
  //   message, its agent missing from GET /agents); (2) a write in the conversation clearing or moving the archive time, or not
  //   moving `updatedAt`; (3) `archived=true` returning live conversations, a match without `archivedAt`; (4) a deleted archived
  //   conversation still in the archive or the search; (5) an outline row for a calls-only answer or a subagent's step, a text
  //   not cut at 200 characters, an outline refused for an archived conversation; (6) a subagent's steps in the export file.
  it(
    'INT-3 AC-02.2, AC-02.5, AC-02.6, AC-03.2, AC-14.1, AC-14.2, DC-6 .. DC-8, DC-17, DC-18: an archived conversation keeps working, is found as archived, exports and outlines like a live one, and a delete takes it out of the archive and the search',
    async () => {
      const api = chatApi(harness.app, await employee());
      const archived = await conversation(
        api,
        '[ho3-a]',
        'HO3 Zephyrledger review',
        'HO3 first answer.',
      );
      const live = await conversation(
        api,
        '[ho3-live]',
        'HO3 Zephyrledger plan',
      );
      await archive(api, archived, true);
      const before = await api.getThread(archived);

      // A message to the archived conversation: the chat starts a subagent and answers after its report.
      const prompt = 'HO3 count the ledger rows';
      harness.model.script({ task: prompt }, [
        {
          text: 'HO3 sub step',
          calls: [{ tool: 'task_create', args: { subject: 'HO3 count rows' } }],
        },
        { text: 'HO3 sub final' },
      ]);
      replies.on('[ho3-b]', { text: 'HO3 done.' }, [
        {
          calls: [
            {
              tool: START_AGENT_TOOL,
              args: {
                agent: BUILTIN.generalPurpose.name,
                description: 'HO3 rows',
                prompt,
              },
            },
          ],
        },
        { text: 'HO3 started.' },
      ]);
      const long = `[ho3-b] ${'x'.repeat(250)}`;
      await api.send(archived, long);
      await untilAnswered(api, archived, 'HO3 done.');
      const after = await api.getThread(archived);
      expect(after.archivedAt).toBe(before.archivedAt);
      expect(after.updatedAt > before.updatedAt).toBe(true);
      expect((await archivePage(api)).threads.map(({ id }) => id)).toEqual([
        archived,
      ]);
      expect((await layout(api)).dates).toEqual([live]);
      const [agent] = await api.threadAgents(archived);
      expect(
        (await api.agentList()).agents.map(({ agentId, threadId }) => [
          agentId,
          threadId,
        ]),
      ).toContainEqual([agent?.agentId, archived]);

      expect(
        (await outline(api, archived)).rows.map(({ author, text, files }) => [
          author,
          text,
          files,
        ]),
      ).toEqual([
        ['employee', '[ho3-a] start HO3 Zephyrledger review', []],
        ['agent', 'HO3 first answer.', []],
        ['employee', long.slice(0, 200), []],
        ['agent', 'HO3 started.', []],
        ['agent', 'HO3 done.', []],
      ]);

      const file = await exportText(api, archived);
      const parsed = JSON.parse(file) as ExportFile;
      expect(parsed.entries.map(({ kind }) => kind)).toContain('child_report');
      expect(file).toContain(START_AGENT_TOOL);
      expect(file).toContain('HO3 sub final');
      expect(file).not.toContain('HO3 sub step');

      const matches = async (archivedOnly: boolean) =>
        (await search(api, 'zephyrledger', archivedOnly)).matches.map(
          ({ threadId, archivedAt }) => [threadId, archivedAt],
        );
      const archivedMatches = await matches(true);
      expect(archivedMatches.length).toBeGreaterThan(0);
      expect(new Set(archivedMatches.map((match) => match.join()))).toEqual(
        new Set([[archived, after.archivedAt].join()]),
      );
      expect(
        new Set((await matches(false)).map((match) => match.join())),
      ).toEqual(
        new Set([[archived, after.archivedAt].join(), [live, null].join()]),
      );

      await api.deleteThread(archived);
      expect((await archivePage(api)).threads).toEqual([]);
      expect(await matches(true)).toEqual([]);
      expect(
        (await matches(false)).map(([threadId]) => threadId),
      ).not.toContain(archived);
    },
    TEST_TIMEOUT_MS,
  );

  // INT-4 -------------------------------------------------------------------------------------------------------------
  // AC: AC-03.1 "one file with every message in order, the document and the attached file". AC-04.1 "the same messages, times,
  //   documents and files under «<title> (import)», first in Today". AC-04.3 "the importer owns it, the author's side does not
  //   change". AC-04.4 "the agent of the imported conversation reads the history; the model is not called by the import". DC-9,
  //   DC-11 .. DC-14, DC-16.
  // Business constraints: data integrity of the export and the import (Flow 3, Flow 4), isolation between users.
  // Catches: (1) an entry, its time, a document or a file's bytes lost or changed on the way out or back in; (2) a file id in the
  //   entries left pointing at the author's row (the importer's download fails, or reaches the author's file); (3) `forkedFrom`
  //   not the file's last entry or carrying a source; (4) the import calling the model, leaving the conversation not waiting for
  //   a message, or writing into the author's conversation; (5) the history not reaching the model of the new conversation.
  it(
    "INT-4 AC-03.1, AC-04.1, AC-04.3, AC-04.4, DC-9, DC-11 .. DC-14, DC-16: another employee's import of an export file is the same conversation under new ids, owned by him, and its agent continues it",
    async () => {
      const a = await employee();
      const b = await employee();
      const apiA = chatApi(harness.app, a);
      const apiB = chatApi(harness.app, b);
      const bytes = Buffer.from('HO4 attached notes: two payments failed.');
      const attached = await upload(a, 'ho4-notes.txt', bytes);
      const first = replies.on('[ho4-a]', { text: 'HO4 summary written.' }, [
        {
          calls: [
            {
              tool: NOTEPAD_CREATE_TOOL,
              args: {
                title: 'HO4 Summary',
                description: 'HO4 notes',
                text: 'HO4 document text',
              },
            },
          ],
        },
      ]);
      const { id: source } = await apiA.createThread();
      await sendFiles(apiA, source, '[ho4-a] summarise the notes', [
        attached.id,
      ]);
      await untilAnswered(apiA, source, 'HO4 summary written.');
      await apiA.renameThread(source, 'HO4 Payment errors');

      const exported = await apiA.raw('get', `/threads/${source}/export`);
      expect(exported.status).toBe(200);
      expect(exported.headers['content-type']).toBe(
        'application/json; charset=utf-8',
      );
      expect(exported.headers['content-disposition']).toBe('attachment');
      const text = exported.text;
      const file = JSON.parse(text) as ExportFile;
      expect(file).toMatchObject({
        format: 'overture-os.conversation',
        title: 'HO4 Payment errors',
      });
      expect(file.entries.map(({ seq }) => seq)).toEqual(
        file.entries.map((_, index) => index + 1),
      );
      expect(file.entries[0]?.kind).toBe('task');
      expect(file.documents.map(({ title, text }) => [title, text])).toEqual([
        ['HO4 Summary', 'HO4 document text'],
      ]);
      expect(file.files.map(({ id, name, data }) => [id, name, data])).toEqual([
        [attached.id, 'ho4-notes.txt', bytes.toString('base64')],
      ]);
      const lastSeq = file.entries.at(-1)?.seq;
      const modelCalls = first.calls.length;

      const imported = await expectBody(
        importRequest(b, text),
        201,
        ThreadSummarySchema,
      );
      expect(imported).toMatchObject({
        title: 'HO4 Payment errors (import)',
        forkedFrom: { threadId: null, title: null, throughSeq: lastSeq },
        pinned: false,
        sectionId: null,
        archivedAt: null,
      });
      expect(first.calls).toHaveLength(modelCalls);
      expect((await apiB.listThreads()).threads[0]?.id).toBe(imported.id);
      const waiting = await apiB.history(imported.id);
      expect([waiting.chat.status, waiting.pending]).toEqual(['idle', []]);

      // The importer's own export: the entries up to the file's last one are the file's, the file id is the new row's.
      const again = JSON.parse(
        await exportText(apiB, imported.id),
      ) as ExportFile;
      const [newFile] = again.files;
      expect(newFile?.id).not.toBe(attached.id);
      expect(
        again.files.map(({ name, data, createdAt }) => [name, data, createdAt]),
      ).toEqual(
        file.files.map(({ name, data, createdAt }) => [name, data, createdAt]),
      );
      expect(
        again.documents.map(({ id: _id, ...document }) => document),
      ).toEqual(file.documents.map(({ id: _id, ...document }) => document));
      expect(again.entries.filter(({ seq }) => seq <= (lastSeq ?? 0))).toEqual(
        JSON.parse(
          JSON.stringify(file.entries).replaceAll(
            attached.id,
            newFile?.id ?? '',
          ),
        ),
      );
      expect(again.entries.at(-1)).toMatchObject({
        kind: 'event',
        content: { event: 'forked' },
      });
      const fromImported = await download(b, imported.id, newFile?.id ?? '');
      expect([fromImported.status, fromImported.bytes.equals(bytes)]).toEqual([
        200,
        true,
      ]);
      expect((await download(b, imported.id, attached.id)).status).toBe(404);

      // The author's side is untouched.
      expect(await exportText(apiA, source)).toBe(text);
      expect((await apiA.listThreads()).threads.map(({ id }) => id)).toEqual([
        source,
      ]);

      // The agent of the imported conversation reads the history from the file, then the new message.
      const next = replies.on('[ho4-b]', { text: 'HO4 shorter.' });
      await apiB.send(imported.id, '[ho4-b] make it shorter');
      await untilAnswered(apiB, imported.id, 'HO4 shorter.');
      const lines = inputLines(next.calls[0]?.messages ?? []);
      expect(lines.some((line) => line.includes('[ho4-a] summarise'))).toBe(
        true,
      );
      expect(lines).toContain(`assistant: HO4 summary written. []`);
      expect(lines.at(-1)).toBe('user: [ho4-b] make it shorter');
      expect(
        lines.findIndex((line) => line.startsWith('user: [event] forked')),
      ).toBeGreaterThan(0);
    },
    TEST_TIMEOUT_MS,
  );

  // INT-5 -------------------------------------------------------------------------------------------------------------
  // AC: AC-04.7 "a damaged file is refused with its reason, no conversation is created". AC-04.8 "a file inside larger than the
  //   conversation file limit is refused naming it". AC-04.9 "a body over 25 MB is refused naming 25 MB". DC-15; Contract
  //   Definitions «POST /api/threads/import» (IMPORT_INVALID on deep JSON, START_REFUSED). AC-14.1 (every row of a long history).
  //   The import hardening: entries inserted in chunks.
  // Business constraints: data integrity (a refusal writes nothing), limits.
  // Catches: (1) a refusal that leaves a conversation or a file row behind; (2) deep JSON crashing the route (500) instead of
  //   IMPORT_INVALID; (3) the inner file limit read from a constant instead of the current setting, or not naming the file;
  //   (4) the body limit not applied before the parse; (5) an employee without the main chat getting a conversation; (6) a long
  //   history over the bind limit of one insert (the chunking) failing or losing entries.
  it(
    'INT-5 AC-04.7 .. AC-04.9, AC-14.1, DC-15: a refused import writes nothing; a history over one insert is imported whole',
    async () => {
      const author = await employee();
      const importer = await employee();
      const outsider = await createEmployee(harness.app, admin);
      users.push(outsider.id);
      const apiAuthor = chatApi(harness.app, author);
      const attached = await upload(
        author,
        'ho5-notes.txt',
        Buffer.from('HO5 notes'),
      );
      replies.on('[ho5]', { text: 'HO5 answered.' });
      const { id: source } = await apiAuthor.createThread();
      await sendFiles(apiAuthor, source, '[ho5] hello', [attached.id]);
      await untilAnswered(apiAuthor, source, 'HO5 answered.');
      const base = JSON.parse(
        await exportText(apiAuthor, source),
      ) as ExportFile;
      const withFile = (data: Buffer): string =>
        JSON.stringify({
          ...base,
          files: base.files.map((file) => ({
            ...file,
            size: data.length,
            data: data.toString('base64'),
          })),
        });
      const deep = JSON.stringify({
        ...base,
        toolResults: [{ callId: 'c1', value: 'DEEP', text: '' }],
      }).replace('"DEEP"', `${'['.repeat(100_000)}${']'.repeat(100_000)}`);
      const { format: _format, ...unmarked } = base;

      const settings = z.object({ maxFileMb: z.number() });
      const { maxFileMb } = await expectBody(
        apiRequest(harness.app, admin, 'get', '/admin/files'),
        200,
        settings,
      );
      await expectBody(
        apiRequest(harness.app, admin, 'put', '/admin/files', {
          maxFileMb: 1,
        }),
        200,
        settings,
      );
      try {
        const rows: readonly {
          row: string;
          session: Session;
          file: () => string | Buffer;
          status: number;
          body: object;
        }[] = [
          {
            row: 'not JSON',
            session: importer,
            file: () => 'not an export file',
            status: 400,
            body: { errorCode: 'IMPORT_INVALID' },
          },
          {
            row: 'no format mark',
            session: importer,
            file: () => JSON.stringify(unmarked),
            status: 400,
            body: { errorCode: 'IMPORT_INVALID' },
          },
          {
            row: 'JSON nested past the check',
            session: importer,
            file: () => deep,
            status: 400,
            body: { errorCode: 'IMPORT_INVALID' },
          },
          {
            row: 'a file inside over the current limit',
            session: importer,
            file: () => withFile(Buffer.alloc(1_100_000, 'a')),
            status: 413,
            body: {
              errorCode: 'IMPORT_FILE_TOO_LARGE',
              fileName: 'ho5-notes.txt',
              limitMb: 1,
            },
          },
          {
            row: 'a body over 25 MB',
            session: importer,
            file: () => Buffer.alloc(26 * 1_048_576, ' '),
            status: 413,
            body: { errorCode: 'FILE_TOO_LARGE', limitMb: 25 },
          },
          {
            row: 'an employee without the main chat',
            session: outsider,
            file: () => JSON.stringify(base),
            status: 409,
            body: { errorCode: 'START_REFUSED' },
          },
        ];
        for (const { row, session, file, status, body } of rows) {
          const answer = await importRequest(session, file());
          expect({ row, status: answer.status }).toEqual({ row, status });
          expect({ row, body: answer.body as unknown }).toMatchObject({
            row,
            body,
          });
        }
      } finally {
        await expectBody(
          apiRequest(harness.app, admin, 'put', '/admin/files', {
            maxFileMb,
          }),
          200,
          settings,
        );
      }
      for (const session of [importer, outsider]) {
        const api = chatApi(harness.app, session);
        expect((await api.listThreads()).threads).toEqual([]);
        const { rows } = await harness.pool.query<{ count: number }>(
          'select count(*)::int as count from app.files where owner_id = $1',
          [session.id],
        );
        expect(rows[0]?.count).toBe(0);
      }

      // A history over the bind limit of one insert: 14 000 messages after the first.
      const [task, answer] = base.entries;
      if (task === undefined || answer?.kind !== 'model_answer')
        throw new Error('The base export is not a task and an answer');
      const messages = 14_000;
      const long = JSON.stringify({
        ...base,
        title: 'HO5 long',
        entries: [
          task,
          ...Array.from({ length: messages }, (_, index) =>
            index % 2 === 0
              ? {
                  seq: index + 2,
                  kind: 'user_message',
                  content: {
                    ...task.content,
                    files: [],
                    text: `HO5 message ${index}`,
                  },
                  createdAt: task.createdAt,
                }
              : {
                  seq: index + 2,
                  kind: 'model_answer',
                  content: { ...answer.content, text: `HO5 answer ${index}` },
                  createdAt: answer.createdAt,
                },
          ),
        ],
      });
      const apiImporter = chatApi(harness.app, importer);
      const imported = await expectBody(
        importRequest(importer, long),
        201,
        ThreadSummarySchema,
      );
      expect(imported).toMatchObject({
        title: 'HO5 long (import)',
        forkedFrom: { throughSeq: messages + 1 },
      });
      const { rows } = await outline(apiImporter, imported.id);
      expect(rows).toHaveLength(messages + 1);
      expect(rows.map(({ seq }) => seq)).toEqual(
        rows.map((_, index) => index + 1),
      );
      expect(rows.at(-1)).toMatchObject({
        author: 'agent',
        text: `HO5 answer ${messages - 1}`,
      });
    },
    TEST_TIMEOUT_MS,
  );

  // INT-6 -------------------------------------------------------------------------------------------------------------
  // AC: read-marks KD-2, AC-15.2, DC-1 "Mark as unread puts the mark just before the main agent's last answer and never raises it; a
  //   conversation without such an answer keeps its mark (204)"; KD-4 `answered` of the list row. An answer is a `model_answer`
  //   without tool calls: an answer that only calls tools is not one.
  // Business constraints: data integrity of the read mark.
  // Catches: (1) the mark set to the answer itself (the answer stays read) or to the last entry; (2) a mark below the answer raised
  //   to it (an older unread answer turns read); (3) a conversation without an answer moved to 0 or refused; (4) an answer with tool
  //   calls taken as the last answer; (5) `answered` true for a conversation whose agent only called tools.
  it(
    'INT-6 KD-2, KD-4, AC-15.2: PUT /unread puts the mark just before the last answer without calls, never raises it, and keeps it without an answer',
    async () => {
      const api = chatApi(harness.app, await employee());
      const callsOnly = {
        calls: [{ tool: 'ho6_no_such_tool', args: {} }],
      };
      /** One conversation: its messages in order, each answered with text, or with a calls-only answer and then a provider error. */
      type Row = {
        label: string;
        turns: { marker: string; answer: 'text' | 'calls_then_error' }[];
        readFirst: boolean;
        /** Whether the row's mark goes down: a guard that the rows cover both outcomes. */
        lowered: boolean;
      };
      const rows: readonly Row[] = [
        {
          label: 'read answer',
          turns: [{ marker: '[ho6-a]', answer: 'text' }],
          readFirst: true,
          lowered: true,
        },
        {
          label: 'mark already below the answer',
          turns: [{ marker: '[ho6-b]', answer: 'text' }],
          readFirst: false,
          lowered: false,
        },
        {
          label: 'no answer',
          turns: [{ marker: '[ho6-c]', answer: 'calls_then_error' }],
          readFirst: true,
          lowered: false,
        },
        {
          label: 'an answer, then one with calls only',
          turns: [
            { marker: '[ho6-d1]', answer: 'text' },
            { marker: '[ho6-d2]', answer: 'calls_then_error' },
          ],
          readFirst: true,
          lowered: true,
        },
      ];
      for (const row of rows) {
        const { id } = await api.createThread();
        for (const { marker, answer } of row.turns) {
          if (answer === 'text') {
            replies.on(marker, { text: `${marker} answered.` });
            await api.send(id, `${marker} ask`);
            await untilAnswered(api, id, `${marker} answered.`);
          } else {
            replies.on(marker, modelError(), [callsOnly]);
            await api.send(id, `${marker} ask`);
            await waitFor(
              () => api.history(id),
              (view) => view.chat.status === 'failed',
              `the failed turn of ${marker}`,
            );
          }
        }
        if (row.readFirst)
          await expectBody(
            api.raw('put', `/threads/${id}/seen`, {}),
            204,
            NoBodySchema,
          );
        const view = await api.history(id);
        const markBefore = view.seenThroughSeq;
        const lastAnswer = view.entries.findLast(
          (entry) =>
            entry.kind === 'model_answer' &&
            entry.content.toolCalls.length === 0,
        );
        const expected =
          lastAnswer === undefined
            ? markBefore
            : Math.min(markBefore, lastAnswer.seq - 1);

        await expectBody(
          api.raw('put', `/threads/${id}/unread`),
          204,
          NoBodySchema,
        );

        const listed = (await api.listThreads()).threads.find(
          (thread) => thread.id === id,
        );
        expect({
          row: row.label,
          mark: (await api.history(id)).seenThroughSeq,
          lowered: expected < markBefore,
          answered: listed?.answered,
        }).toEqual({
          row: row.label,
          mark: expected,
          lowered: row.lowered,
          answered: lastAnswer !== undefined,
        });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
