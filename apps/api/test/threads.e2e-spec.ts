// agent-platform / chat - the former conversation routes over the root sessions
// Design Doc: docs/features/agent-platform/design-chat.md (v1.2), Contract Definitions (the former list, create,
// rename and delete keep their routes and shapes); AC-14.3 (list, rename, delete).
// Rewritten from the Mastra-based `threads.e2e-spec.ts` (work plan T6.4): the data is created through the API
// (`POST /threads` and the first message, which creates the conversation; `PATCH /threads/:id`) one request after
// another, so the rows get their own `updatedAt`.
// Proven elsewhere: isolation of the owners (INT-4 of `agent-platform-chat.int.e2e-spec.ts`); the move to the top on a send and a
// deleted conversation, gone from the list and 404 on every route (INT-3 A of that file); the cursor's shapes
// (`thread-cursor.spec.ts`).
//
// Harness: one `createTestApp()` per file (no runtime workers: a first message only creates the root, nothing
// answers it), the run's default chat model and role of `conversationsSetup`, real Postgres
// (`pnpm db:up`), real session check; every case uses its own user (`createUser` of support/session.ts), so rows of one case never meet
// another's. Response bodies are parsed with the `@overture-os/contracts` schemas.

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AdminUserDetailSchema,
  DEEP_AGENT_TASK_TYPE,
  ThreadListResponseSchema,
  ThreadSummarySchema,
  type ThreadListResponse,
  type ThreadSummary,
} from '@overture-os/contracts';
import { QUESTION_TASK_TYPE } from '@overture-os/runtime';

import { removeRunRows } from './support/access';
import { chatApi, expectBody, expectError, type ChatApi } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  conversationsSetup,
  startConversation,
  type ConversationsSetup,
} from './support/library';
import {
  apiRequest,
  createUser,
  seedSuperAdmin,
  signInWithPassword,
  type Session,
} from './support/session';

/** Creating 120 conversations one by one plus a page walk exceeds the default 5 s. */
const BULK_TEST_TIMEOUT_MS = 60_000;

const NOT_FOUND_BODY = {
  statusCode: 404,
  message: 'Thread not found',
  error: 'Not Found',
  errorCode: 'THREAD_NOT_FOUND',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let harness: TestApp;
/** The file's administrator: creates the users. */
let admin: Session;
/** What the users need to start a conversation. */
let setup: ConversationsSetup | undefined;

beforeAll(async () => {
  harness = await createTestApp();
  // Every first message starts a title in the background; it answers, so no title call fails.
  harness.model.completeText({ text: 'Title' });
  admin = await seedSuperAdmin(harness.app, `e2e-admin-${randomUUID()}`);
  setup = await conversationsSetup(harness.app, admin);
}, BULK_TEST_TIMEOUT_MS);

afterAll(async () => {
  if (harness === undefined) return;
  try {
    try {
      await setup?.restore();
    } finally {
      if (admin !== undefined)
        await removeRunRows(harness.pool, {
          models: setup === undefined ? [] : [setup.model],
          roles: setup === undefined ? [] : [setup.roleId],
          users: [admin.id],
        });
    }
  } finally {
    await harness.close();
  }
}, BULK_TEST_TIMEOUT_MS);

/** The API as a fresh user who may start a conversation. */
async function asNewUser(): Promise<ChatApi> {
  if (setup === undefined) throw new Error('the suite has no setup');
  return setup.newUser();
}

/** Creates `count` conversations, each by its first message, one after another. */
async function createConversations(
  api: ChatApi,
  count: number,
): Promise<ThreadSummary[]> {
  const created: ThreadSummary[] = [];
  for (let index = 0; index < count; index += 1)
    created.push(await startConversation(api));
  return created;
}

/**
 * The root of the conversation answered and waits for the next message (improvements design-server.md, «How the
 * conversation state works»): an answer without calls at seq 2, written as the step would, since no worker runs here.
 */
async function answerAndWait(rootId: string): Promise<void> {
  await entryAndWait(rootId, 'model_answer', {
    text: 'Done',
    toolCalls: [],
    generationId: 'generation-1',
    firstTokenAt: null,
  });
}

/** As {@link answerAndWait}, with the turn's `failed` event at seq 2 instead of an answer. */
async function failAndWait(rootId: string): Promise<void> {
  await entryAndWait(rootId, 'event', {
    event: 'failed',
    reason: 'model_error',
    model: null,
  });
}

/** One history entry at seq 2, then the root waits for the next message, as the step would leave it. */
async function entryAndWait(
  rootId: string,
  kind: string,
  content: object,
): Promise<void> {
  await harness.pool.query(
    `INSERT INTO app.messages (conversation_id, seq, kind, content) VALUES ($1, 2, $2, $3)`,
    [rootId, kind, JSON.stringify(content)],
  );
  await harness.pool.query(
    `UPDATE app.runtime_tasks SET status = 'waiting', wait_reason = 'messages' WHERE task_id = $1`,
    [rootId],
  );
}

/** A subagent under the root that waits on its own question to the user: a subagent's card. */
async function openSubagentCard(
  rootId: string,
  ownerId: string,
): Promise<void> {
  const subagentId = randomUUID();
  await harness.pool.query(
    `UPDATE app.runtime_tasks SET status = 'waiting', wait_reason = 'children' WHERE task_id = $1`,
    [rootId],
  );
  await harness.pool.query(
    `INSERT INTO app.runtime_tasks (task_id, type, owner_id, parent_id, root_id, depth, input, status, wait_reason)
     VALUES ($1, $2, $3, $4, $4, 1, '{}', 'waiting', 'children'),
            ($5, $6, $3, $1, $4, 2, '{}', 'waiting', 'human')`,
    [
      subagentId,
      DEEP_AGENT_TASK_TYPE,
      ownerId,
      rootId,
      randomUUID(),
      QUESTION_TASK_TYPE,
    ],
  );
}

/**
 * The ids in the list order of the contract — `updatedAt` descending, then `id` descending — computed from
 * the summaries the creates returned, independently of the list route.
 */
function listOrder(summaries: readonly ThreadSummary[]): string[] {
  return summaries
    .toSorted((a, b) =>
      a.updatedAt === b.updatedAt
        ? a.id < b.id
          ? 1
          : -1
        : a.updatedAt < b.updatedAt
          ? 1
          : -1,
    )
    .map((summary) => summary.id);
}

type Page = { ids: string[]; nextCursor: string | null };

function pageOf(response: ThreadListResponse): Page {
  return {
    ids: response.threads.map((thread) => thread.id),
    nextCursor: response.nextCursor,
  };
}

/** Follows `nextCursor` from `cursor` until null; bounded, so a cursor loop fails instead of hanging. */
async function walkFrom(
  api: ChatApi,
  cursor: string | null,
  pages: Page[],
): Promise<Page[]> {
  let next = cursor;
  while (next !== null && pages.length < 10) {
    const page = pageOf(await api.listThreads(next));
    pages.push(page);
    next = page.nextCursor;
  }
  return pages;
}

describe('agent-platform / chat - the former conversation routes over the root sessions (real AppModule + real Postgres)', () => {
  // ---------------------------------------------------------------------------------------------------------------
  // GET /threads - pages, cursor, owner header
  // ---------------------------------------------------------------------------------------------------------------
  describe('GET /threads', () => {
    // AC-14.3 (list), former AC-13.2a: a delete and a rename between pages 2 and 3.
    // Catches: a positional (offset) cursor that skips a conversation after a delete, or a renamed (raised) conversation
    //   returned again on a later page of the same walk.
    it(
      'continues after the cursor when a page-1 conversation is deleted and a page-5 one is renamed to the top between pages 2 and 3',
      async () => {
        const api = await asNewUser();
        const expected = listOrder(await createConversations(api, 120));
        const deletedId = expected[4];
        const raisedId = expected[84];
        if (deletedId === undefined || raisedId === undefined)
          throw new Error('fewer than 120 conversations');

        const pages = [pageOf(await api.listThreads())];
        pages.push(
          pageOf(await api.listThreads(pages[0]?.nextCursor ?? undefined)),
        );
        await api.deleteThread(deletedId);
        await api.renameThread(raisedId, 'Raised');
        await walkFrom(api, pages[1]?.nextCursor ?? null, pages);

        expect(pages).toHaveLength(6);
        expect(pages[0]?.ids).toContain(deletedId);
        const later = pages.slice(2).flatMap((page) => page.ids);
        expect(later).toEqual(
          expected.slice(40).filter((id) => id !== raisedId),
        );
        expect(later).toHaveLength(79);
        const union = pages.flatMap((page) => page.ids);
        expect(union).toHaveLength(119);
        expect(new Set(union).size).toBe(119);
        expect(union).not.toContain(raisedId);
        expect(pages[5]?.ids).toHaveLength(19);
        expect(pages[5]?.nextCursor).toBeNull();
        expect((await api.listThreads()).threads[0]).toMatchObject({
          id: raisedId,
          title: 'Raised',
        });
      },
      BULK_TEST_TIMEOUT_MS,
    );

    // improvements UC-11 (AC-06.1, AC-06.2, NFR-02): the page's facts reach `state`, a mark from another session of
    // the same user clears it, and another user can neither mark nor see the mark. The order of the states and
    // a read failure are rows of the `conversationState` table test (chat-status.spec.ts).
    // Catches: facts read for the wrong conversation or not read at all, a subagent's card shown as plain work, a mark
    //   that does not clear `state`, goes down or past the last entry, a mark accepted on another user's conversation.
    it('lists new_answer, waiting_for_you and working; a mark from a second session clears the state; Boris gets 404', async () => {
      if (setup === undefined) throw new Error('the suite has no setup');
      const login = `e2e-${randomUUID()}`;
      const password = 'e2e-password-12';
      const anna = await createUser(harness.app, admin, {
        login,
        password,
      });
      await expectBody(
        apiRequest(
          harness.app,
          admin,
          'put',
          `/admin/users/${anna.id}/roles/${setup.roleId}`,
        ),
        200,
        AdminUserDetailSchema,
      );
      const annaApi = chatApi(harness.app, anna);
      const answered = await startConversation(annaApi);
      const carded = await startConversation(annaApi);
      const working = await startConversation(annaApi);
      await answerAndWait(answered.id);
      await openSubagentCard(carded.id, anna.id);

      const stateOf = async (api: ChatApi) =>
        Object.fromEntries(
          (await api.listThreads()).threads.map((thread) => [
            thread.id,
            thread.state,
          ]),
        );

      expect(await stateOf(annaApi)).toEqual({
        [answered.id]: 'new_answer',
        [carded.id]: 'waiting_for_you',
        [working.id]: 'working',
      });
      expect((await annaApi.history(answered.id)).seenThroughSeq).toBe(0);

      const secondSession = chatApi(
        harness.app,
        await signInWithPassword(harness.app, login, password),
      );
      const marked = await secondSession.raw(
        'put',
        `/threads/${answered.id}/seen`,
        { throughSeq: 99 },
      );
      expect(marked.status).toBe(204);
      expect(
        (
          await secondSession.raw('put', `/threads/${answered.id}/seen`, {
            throughSeq: 0,
          })
        ).status,
      ).toBe(204);

      expect((await stateOf(annaApi))[answered.id]).toBeNull();
      expect((await annaApi.history(answered.id)).seenThroughSeq).toBe(2);

      const boris = await asNewUser();
      expect(
        await expectError(
          boris.raw('put', `/threads/${working.id}/seen`, { throughSeq: 1 }),
          404,
        ),
      ).toEqual(NOT_FOUND_BODY);
      expect(await boris.listThreads()).toEqual({
        threads: [],
        pinned: [],
        sections: [],
        nextCursor: null,
        counts: null,
        assistant: null,
      });
      expect((await annaApi.history(working.id)).seenThroughSeq).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------
  // GET /threads?filter=attention and PUT /threads/seen - the notification centre
  // ---------------------------------------------------------------------------------------------------------------
  // attention-push design-notification-centre.md UC-1 (AC-10.1, AC-10.2, AC-10.4, AC-12.1, AC-12.2, DC-2, DC-6) and
  // UC-E1 (NFR-05, DC-8). Isolation: the second user is the super administrator with no conversations of his own,
  // so his rights give no bypass. The order inside one group and the state rule are the unit tables of
  // `attention-page.spec.ts` and `chat-status.spec.ts`; here one conversation per group proves the wiring.
  // Catches: (1) a group missing, out of order, or a working / read conversation listed; an archived or pinned conversation
  //   left out of the centre; `counts` counted on the page instead of every group, or `pinned` / `sections` sent with the
  //   filter; (2) mark-all that leaves a new answer or a failure (archived or pinned included) unread, or touches a
  //   conversation waiting for the user; (3) the centre read or mark-all without the owner condition: the super
  //   administrator sees Anna's rows or his mark-all clears them.
  it('lists the waiting, new-answer and failed conversations with counts, mark-all clears all but the waiting one, and the super administrator neither sees nor marks them', async () => {
    const anna = await asNewUser();
    const waiting = await startConversation(anna);
    const archived = await startConversation(anna);
    const pinned = await startConversation(anna);
    await startConversation(anna); // working
    const read = await startConversation(anna);
    await openSubagentCard(waiting.id, anna.session.id);
    await answerAndWait(archived.id);
    await answerAndWait(read.id);
    await failAndWait(pinned.id);
    for (const [path, body] of [
      [`/threads/${archived.id}/archived`, { archived: true }],
      [`/threads/${pinned.id}/place`, { place: 'pinned' }],
      [`/threads/${read.id}/seen`, {}],
    ] as const)
      expect((await anna.raw('put', path, body)).status).toBe(204);

    const centre = (api: ChatApi) =>
      expectBody(
        api.raw('get', '/threads?filter=attention'),
        200,
        ThreadListResponseSchema,
      );
    const rowsOf = (page: ThreadListResponse) =>
      page.threads.map(({ id, state }) => [id, state]);

    const before = await centre(anna);
    expect({ ...before, threads: rowsOf(before) }).toEqual({
      threads: [
        [waiting.id, 'waiting_for_you'],
        [archived.id, 'new_answer'],
        [pinned.id, 'failed'],
      ],
      pinned: null,
      sections: null,
      nextCursor: null,
      counts: { waitingForYou: 1, newAnswer: 1, failed: 1 },
      assistant: null,
    });

    // UC-E1: the super administrator reads an empty centre and his mark-all changes nothing of Anna's.
    const superAdmin = chatApi(harness.app, admin);
    expect(await centre(superAdmin)).toEqual({
      threads: [],
      pinned: null,
      sections: null,
      nextCursor: null,
      counts: { waitingForYou: 0, newAnswer: 0, failed: 0 },
      assistant: null,
    });
    expect((await superAdmin.raw('put', '/threads/seen')).status).toBe(204);
    expect(await centre(anna)).toEqual(before);

    // UC-1: Anna's mark-all leaves only the conversation waiting for her; the pinned failure is read in the list too.
    expect((await anna.raw('put', '/threads/seen')).status).toBe(204);
    const after = await centre(anna);
    expect([rowsOf(after), after.counts]).toEqual([
      [[waiting.id, 'waiting_for_you']],
      { waitingForYou: 1, newAnswer: 0, failed: 0 },
    ]);
    expect(
      (await anna.listThreads()).pinned?.map(({ id, state }) => [id, state]),
    ).toEqual([[pinned.id, null]]);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // POST /threads
  // ---------------------------------------------------------------------------------------------------------------
  // Contract Definitions: POST /threads -> 201, title: null, a server UUID; nothing is written — the conversation
  // appears, first in the list, with its first message.
  // Catches: a client-provided id honoured, a default title instead of null, an empty conversation that is listed or
  //   readable before its first message, the conversation not first in the list after it.
  it('hands out a server UUID with title null, lists and reads nothing until the first message, then lists the conversation first', async () => {
    const api = await asNewUser();
    const older = await startConversation(api);

    const body = await expectBody(
      api.raw('post', '/threads', { id: 'client-id' }),
      201,
      ThreadSummarySchema,
    );

    expect(body.title).toBeNull();
    expect(body.id).toMatch(UUID);
    expect(body.id).not.toBe('client-id');
    expect(body.createdAt).toBe(body.updatedAt);
    expect(
      (await api.listThreads()).threads.map((thread) => thread.id),
    ).toEqual([older.id]);
    expect(
      await expectError(api.raw('get', `/threads/${body.id}`), 404),
    ).toEqual(NOT_FOUND_BODY);

    await api.send(body.id, 'First message');

    expect(
      (await api.listThreads()).threads.map((thread) => thread.id),
    ).toEqual([body.id, older.id]);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // PATCH /threads/:id
  // ---------------------------------------------------------------------------------------------------------------
  // Catches: an untrimmed title persisted, a response that differs from the list, the 200-character boundary refused, a
  //   whitespace-only title accepted, or the conversation changed despite the 400.
  it('PATCH /threads/:id saves the trimmed title, returns it in the response and the list, accepts 200 characters, and refuses a whitespace-only one with 400 VALIDATION_FAILED', async () => {
    const api = await asNewUser();
    const { id } = await startConversation(api);
    const longest = 'a'.repeat(200);

    const renamed = await api.renameThread(id, '  Q3 report  ');

    expect(renamed).toMatchObject({ id, title: 'Q3 report' });
    expect(
      (await api.listThreads()).threads.find((thread) => thread.id === id)
        ?.title,
    ).toBe('Q3 report');
    expect((await api.renameThread(id, longest)).title).toBe(longest);

    const refused = await expectError(
      api.raw('patch', `/threads/${id}`, { title: '   ' }),
      400,
    );
    expect(refused.errorCode).toBe('VALIDATION_FAILED');
    expect(refused.message).toEqual([expect.stringContaining('title')]);
    expect((await api.getThread(id)).title).toBe(longest);
  });

  // Catches: U+0000 of a body or a path reaching Postgres, which refuses it with an error (500).
  it('refuses U+0000 in a body and in a path with 400 VALIDATION_FAILED', async () => {
    const api = await asNewUser();
    const { id } = await startConversation(api);

    for (const refused of [
      await expectError(
        api.raw('patch', `/threads/${id}`, { title: 'Q3\u0000' }),
        400,
      ),
      await expectError(api.raw('get', '/threads/a%00'), 400),
    ])
      expect(refused.errorCode).toBe('VALIDATION_FAILED');
  });
});
