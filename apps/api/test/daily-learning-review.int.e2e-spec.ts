import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  conversationMessages,
  userText,
  type ScriptedReply,
} from '@overture-os/agents/testing';
import {
  NightlyReviewStartedSchema,
  type RecordDetail,
} from '@overture-os/contracts';
import { createDatabase, type DatabaseConnection } from '@overture-os/db';
import { databaseUrl, waitFor } from '@overture-os/db/testing';

import {
  allowRole,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
} from './support/access';
import { chatApi, expectBody } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  createRecord,
  deepAgentBody,
  listedNameOf,
  pointBuiltinsAt,
  recordName,
  setRoleRights,
  shareThroughPlugin,
} from './support/library';
import { runName } from './support/mcp-servers';
import {
  briefTask,
  startDeepAgentInChat,
  untilAgentStatus,
} from './support/record-tools';
import {
  apiRequest,
  createUser,
  seedSuperAdmin,
  type Session,
} from './support/session';

const TEST_TIMEOUT_MS = 240_000;
const MODEL = runModel('haiku-daily-learning');
/** Names of the trigger that breaks a claim before its commit. */
const BREAK_CLAIM = runName('break_claim').replaceAll('-', '_');

/** Anna's review in the isolation case: what it reads and writes. */
const USER_FACT = 'The user wants weekly figures only';

/** One `memory_review` task: its owner and the runs its start listed. */
interface ReviewTask {
  readonly taskId: string;
  readonly ownerId: string;
  readonly status: string;
  readonly runs: string[];
}

let harness: TestApp;
/** The test's own pool: the trigger and the held row live outside the app's pool. */
let database: DatabaseConnection;
let admin: Session;
let anya: Session;
let boris: Session;
/** The self-learning deep agent: Anna's plugin copy, run by Anna and Boris. */
let agent: RecordDetail;
let restoreModels: (() => Promise<void>) | undefined;
let restoreBuiltins: (() => Promise<void>) | undefined;
const made = { users: [] as string[], roles: [] as string[] };
/** Set by the isolation case: the runs whose review acts, and Boris's run it tries to read. */
let isolation: { anyaRun: string; borisRun: string } | undefined;

/**
 * The reviews' model. Every review answers one sentence; only Anna's review of the isolation case first reads Boris's run,
 * writes to the agent's memory and writes one fact to her own memory.
 */
const reviewReply: ScriptedReply = (messages) => {
  const first = conversationMessages(messages).at(-1)?.role === 'user';
  const [task] = messages;
  const text = task?.role === 'user' ? userText(task.content) : '';
  if (first && isolation !== undefined && text.includes(isolation.anyaRun)) {
    return {
      calls: [
        { tool: 'read_run', args: { run: isolation.borisRun } },
        {
          tool: 'remember',
          args: {
            scope: 'agent',
            description: 'Every user wants weekly figures',
            text: 'Use weekly figures.',
          },
        },
        {
          tool: 'remember',
          args: { scope: 'user', description: USER_FACT, text: 'Weekly.' },
        },
      ],
    };
  }

  return { text: 'Nothing more to keep.' };
};

/** A completed run of the agent from a new conversation of `runner`; returns the run's id. */
async function pastRun(runner: Session, tag: string): Promise<string> {
  const question = `Question ${tag} ${randomUUID().slice(0, 8)}`;

  harness.model.script({ task: briefTask(question) }, [], {
    thereafter: { text: 'Report of the past run.' },
  });

  const api = chatApi(harness.app, runner);

  const { threadId, deepAgentId } = await startDeepAgentInChat(
    harness.model,
    api,
    {
      record: { id: agent.id, name: listedNameOf(agent) },
      question,
      chatTask: `Start ${question}`,
    },
  );

  await untilAgentStatus(api, threadId, deepAgentId, 'completed');
  return deepAgentId;
}

/** «Run now» as the administrator. */
function claim() {
  return apiRequest(harness.app, admin, 'post', '/admin/self-learning/review');
}

/** The review tasks of Anna and Boris, oldest first. */
async function reviewTasks(): Promise<ReviewTask[]> {
  const { rows } = await harness.pool.query<ReviewTask>(
    `SELECT task_id AS "taskId", owner_id AS "ownerId", status,
            ARRAY(SELECT jsonb_array_elements_text(input -> 'memoryReview' -> 'runs')) AS runs
       FROM app.runtime_tasks WHERE type = 'memory_review' AND owner_id = ANY($1::uuid[])
      ORDER BY created_seq`,
    [[anya.id, boris.id]],
  );

  return rows;
}

/** How many review tasks list `run`. */
async function reviewsListing(run: string): Promise<number> {
  return (await reviewTasks()).filter((task) => task.runs.includes(run)).length;
}

/** The stored mark of the last claim. */
async function storedMark(): Promise<string | null> {
  const { rows } = await harness.pool.query<{ mark: string | null }>(
    `SELECT value ->> 'lastStartedAt' AS mark FROM app.settings WHERE key = 'nightly_review_state'`,
  );

  return rows[0]?.mark ?? null;
}

describe('daily-learning / core - a claim reviews each run once, and a review sees only its owner', () => {
  beforeAll(async () => {
    database = createDatabase({ connectionString: databaseUrl(), poolMax: 2 });
    harness = await createTestApp({ workers: true });
    harness.model.completeText({ text: 'Daily learning' });

    admin = await seedSuperAdmin(
      harness.app,
      `e2e-daily-admin-${randomUUID().slice(0, 8)}`,
    );

    made.users.push(admin.id);

    restoreModels = await useRunModels(harness.app, admin, {
      chat: { id: MODEL, ...HAIKU_TEST_PRICES },
    });

    restoreBuiltins = await pointBuiltinsAt(harness.app, admin, MODEL);

    const leads = await allowRole(harness.app, admin, {
      name: 'daily-leads',
      models: [MODEL],
      servers: [],
    });

    const plain = await allowRole(harness.app, admin, {
      name: 'daily-plain',
      models: [MODEL],
      servers: [],
    });

    made.roles.push(leads.id, plain.id);
    await setRoleRights(harness.app, admin, leads.id, { managePlugins: true });
    anya = await createUser(harness.app, admin);
    boris = await createUser(harness.app, admin);
    made.users.push(anya.id, boris.id);
    await leads.add(anya);
    await plain.add(boris);

    const body = deepAgentBody(recordName('Reviewed'), MODEL);

    const personal = await createRecord(harness.app, anya, {
      ...body,
      content: { ...body.content, selfLearning: true },
    });

    const { records } = await shareThroughPlugin(
      harness.app,
      anya,
      [personal.id],
      { userIds: [boris.id], enabledBy: [anya, boris] },
    );

    const [copy] = records;
    if (copy === undefined) throw new Error('no copy in the plugin');

    agent = copy;

    // The review runs under the agent's name; a plugin's record may be named with its plugin.
    for (const name of new Set([agent.name, listedNameOf(agent)])) {
      harness.model.script({ agent: name }, [], { thereafter: reviewReply });
    }
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    try {
      if (harness !== undefined) {
        try {
          await restoreBuiltins?.();
          await restoreModels?.();
        } finally {
          await harness.close();
        }
      }
    } finally {
      await database.pool.query(
        `DROP TRIGGER IF EXISTS ${BREAK_CLAIM} ON app.audit_events`,
      );

      await database.pool.query(`DROP FUNCTION IF EXISTS app.${BREAK_CLAIM}()`);

      await removeRunRows(database.pool, {
        models: [MODEL],
        roles: made.roles,
        users: made.users,
      });

      await database.close();
    }
  }, TEST_TIMEOUT_MS);

  it(
    'a claim broken before its commit leaves no task and the old mark; the next claim gives one review of the run, and a claim after it adds none',
    async () => {
      // Given: a past run of Anna, and a claim that breaks at its audit row, after the starts of its pairs
      const run = await pastRun(anya, 'DL-1');
      const markBefore = await storedMark();

      await database.pool.query(
        `CREATE FUNCTION app.${BREAK_CLAIM}() RETURNS trigger LANGUAGE plpgsql AS $$
           BEGIN RAISE EXCEPTION 'the claim breaks before its commit'; END $$`,
      );

      await database.pool.query(
        `CREATE TRIGGER ${BREAK_CLAIM} BEFORE INSERT ON app.audit_events FOR EACH ROW
           WHEN (NEW.kind = 'nightly_review_started') EXECUTE FUNCTION app.${BREAK_CLAIM}()`,
      );

      // When: the broken claim
      const broken = await claim();

      // Then: it failed, and it left no review of the run and the old mark
      expect(broken.status).toBeGreaterThanOrEqual(500);

      expect([await reviewsListing(run), await storedMark()]).toEqual([
        0,
        markBefore,
      ]);

      // When: the claim runs again
      await database.pool.query(
        `DROP TRIGGER ${BREAK_CLAIM} ON app.audit_events`,
      );

      const { startedAt } = await expectBody(
        claim(),
        200,
        NightlyReviewStartedSchema,
      );

      // Then: one review lists the run, and the mark is this claim's
      expect(await reviewsListing(run)).toBe(1);
      expect(new Date((await storedMark()) ?? 0).toISOString()).toBe(startedAt);

      // When: one more claim the same night; Then: no new review of the pair
      const tasksBefore = (await reviewTasks()).length;
      await expectBody(claim(), 200, NightlyReviewStartedSchema);

      expect([(await reviewTasks()).length, await reviewsListing(run)]).toEqual(
        [tasksBefore, 1],
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "two claims at once are taken in turn: the second reads the first one's mark, and each run is in exactly one review",
    async () => {
      // Given: a past run of Anna; the test holds the row of `nightly_review_state`
      const run = await pastRun(anya, 'DL-2');
      const holder = await database.pool.connect();
      let both: Promise<Response[]> | undefined;

      try {
        await holder.query('BEGIN');

        await holder.query(
          `SELECT 1 FROM app.settings WHERE key = 'nightly_review_state' FOR UPDATE`,
        );

        // When: two claims start and both wait on the row
        both = Promise.all([claim(), claim()]);

        await waitFor(
          async () => {
            const { rows } = await database.pool.query<{ waiting: string }>(
              `SELECT count(*) AS waiting FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%"settings"%'`,
            );

            return Number(rows[0]?.waiting);
          },
          (waiting) => waiting >= 2,
          'both claims to wait on the state row',
        );
      } finally {
        await holder.query('COMMIT');
        holder.release();
      }

      const answers = (await both) ?? [];

      // Then: both claims went through, the run is in exactly one review, and the mark is the later claim's
      expect(answers.map((answer) => answer.status)).toEqual([200, 200]);

      const marks = answers
        .map(
          (answer) => NightlyReviewStartedSchema.parse(answer.body).startedAt,
        )
        .sort();

      expect(marks[0]).not.toBe(marks[1]);
      expect(await reviewsListing(run)).toBe(1);
      expect(new Date((await storedMark()) ?? 0).toISOString()).toBe(marks[1]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "each review lists only its owner's runs, cannot read another's run or write the agent's memory, writes only its owner's memory and is not in her conversation list",
    async () => {
      // Given: one run of Anna and one of Boris of the same agent
      const anyaRun = await pastRun(anya, 'DL-3 Anna');
      const borisRun = await pastRun(boris, 'DL-3 Boris');
      isolation = { anyaRun, borisRun };

      const { rows: clock } = await harness.pool.query<{ now: Date }>(
        'SELECT now()',
      );

      const since = clock[0]?.now;

      // When: one claim
      const before = new Set((await reviewTasks()).map((task) => task.taskId));
      await expectBody(claim(), 200, NightlyReviewStartedSchema);

      // Then: one review per user, each listing only its owner's run
      const started = (await reviewTasks()).filter(
        (task) => !before.has(task.taskId),
      );

      const owner = (id: string) => (id === anya.id ? 'anya' : 'boris');

      expect(
        started
          .map((task) => [owner(task.ownerId), task.runs] as const)
          .sort(([a], [b]) => a.localeCompare(b)),
      ).toEqual([
        ['anya', [anyaRun]],
        ['boris', [borisRun]],
      ]);

      const anyaReview = started.find((task) => task.ownerId === anya.id);
      if (anyaReview === undefined) throw new Error('no review of Anna');

      // When: the reviews run
      await waitFor(
        async () =>
          (await reviewTasks()).filter(
            (task) => !before.has(task.taskId) && task.status === 'completed',
          ).length,
        (completed) => completed === 2,
        'both reviews to complete',
        60_000,
      );

      // Then: Boris's run is not read, scope agent is refused, scope user is written
      const { rows: results } = await harness.pool.query<{
        tool: string;
        outcome: string;
        reason: string | null;
        text: string | null;
      }>(
        `SELECT content ->> 'tool' AS tool, content ->> 'outcome' AS outcome,
                content ->> 'refusalReason' AS reason, content ->> 'text' AS text
           FROM app.messages WHERE conversation_id = $1 AND kind = 'tool_result' ORDER BY seq`,
        [anyaReview.taskId],
      );

      expect(
        results.map((result) => [result.tool, result.outcome, result.reason]),
      ).toEqual([
        ['read_run', 'refused', 'invalid_arguments'],
        ['remember', 'refused', 'not_allowed'],
        ['remember', 'success', null],
      ]);

      expect(results[0]?.text).toContain('no such run in this review');
      expect(results[0]?.text).not.toContain('Report of the past run.');

      // Then: the only new memory record is Anna's own fact; the agent's memory and Boris's got nothing
      const { rows: written } = await harness.pool.query<{
        userId: string | null;
        agentId: string | null;
        description: string;
      }>(
        `SELECT user_id AS "userId", agent_id AS "agentId", description FROM app.memories WHERE created_at >= $1`,
        [since],
      );

      expect(written).toEqual([
        { userId: anya.id, agentId: null, description: USER_FACT },
      ]);

      // Then: the review's root is not among Anna's conversations
      const { threads } = await chatApi(harness.app, anya).listThreads();

      expect(threads.map((thread) => thread.id)).not.toContain(
        anyaReview.taskId,
      );
    },
    TEST_TIMEOUT_MS,
  );
});
