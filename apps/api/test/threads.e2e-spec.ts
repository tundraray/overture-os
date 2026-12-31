import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  DEEP_AGENT_TASK_TYPE,
  ThreadListResponseSchema,
  type ThreadListResponse,
} from '@overture-os/contracts';
import { QUESTION_TASK_TYPE } from '@overture-os/runtime';

import { removeRunRows } from './support/access';
import { chatApi, expectBody, type ChatApi } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  conversationsSetup,
  startConversation,
  type ConversationsSetup,
} from './support/library';
import { seedSuperAdmin, type Session } from './support/session';

/** Bound of the hooks and of the test; they settle far sooner. */
const TEST_TIMEOUT_MS = 60_000;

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
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  if (harness === undefined) return;

  try {
    try {
      await setup?.restore();
    } finally {
      if (admin !== undefined) {
        await removeRunRows(harness.pool, {
          models: setup === undefined ? [] : [setup.model],
          roles: setup === undefined ? [] : [setup.roleId],
          users: [admin.id],
        });
      }
    }
  } finally {
    await harness.close();
  }
}, TEST_TIMEOUT_MS);

/** The API as a fresh user who may start a conversation. */
async function asNewUser(): Promise<ChatApi> {
  if (setup === undefined) throw new Error('the suite has no setup');

  return setup.newUser();
}

/**
 * The root of the conversation answered and waits for the next message: an answer without calls at seq 2, written as
 * the step would, since no worker runs here.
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

describe('agent-platform / chat - the former conversation routes over the root sessions (real AppModule + real Postgres)', () => {
  // ---------------------------------------------------------------------------------------------------------------
  // GET /threads?filter=attention and PUT /threads/seen - the notification centre
  // ---------------------------------------------------------------------------------------------------------------
  // UC-E1. Isolation: the second user is the super administrator with no conversations of his own,
  // so his rights give no bypass. The order inside one group and the state rule are the unit tables of
  // `attention-page.spec.ts` and `chat-status.spec.ts`; here one conversation per group proves the wiring.
  // Catches: (1) a group missing, out of order, or a working / read conversation listed; an archived or pinned
  // conversation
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
    ] as const) {
      expect((await anna.raw('put', path, body)).status).toBe(204);
    }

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

    // Anna's mark-all leaves only the conversation waiting for her; the pinned failure is read in the list too.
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
});
