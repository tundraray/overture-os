// chat-scheduling / server - API integration (real AppModule + real Postgres, workers on, scripted model)
// Design Doc: docs/features/chat-scheduling/design-server.md, KD-1 .. KD-6, Test Strategy.
// PRD: docs/features/chat-scheduling/prd.md (v1.2) FR-01, FR-02, FR-04, FR-11, FR-14.
// Test type: Integration, run by `pnpm --filter api test:e2e` (never in the default `vitest run`).
// Run only against a test database (DATABASE_URL): this config migrates it on load.
//
// Harness, naming and isolation as in `agent-guidance-server.int.e2e-spec.ts`: `createTestApp({ workers: true })`, unique employees and
// conversations per test, no sleeps (synchronise on rows). The clock is the system's: every rule here is `once` in 2099, so the
// background pass never claims a term, and a schedule's run is started by «Run now» (`POST /schedules/:id/run`), which sends the
// instruction with the schedule's mark as a term does. The API is the lowest level that holds these defects: the two tools are
// registered and wired to `SchedulesService` in `apps/api`.
//
// Budget: Integration 3 of 4, E2E 0.
//
// Proven elsewhere and not repeated here:
// - `schedules-search-memory-schedules.int.e2e-spec.ts`, improvements UC-3 .. UC-7: the access rule of a schedule's run end to end on
//   the MCP fixture - a `read` schedule's changing call and `run_code` write are refused `unattended` and the source is not called once
//   (UC-4, AC-03.1), a `full` schedule's call goes without a card with the schedule's grant on its decision (UC-3, AC-03.2, AC-03.4),
//   `full` without the owner's right is refused `tool_not_in_definition`, the tool not in the run's set (UC-6, AC-03.3), the owner's own turn asks
//   a card at `full` (UC-7, AC-03.5); UC-6 there: another employee's schedule answers as a missing one on the routes.
// - unit, `packages/agents/src/agent/rules/call-rule.spec.ts`: the table of the call rule by level and card kind.
// - unit, `apps/api/src/schedules/schedule-rule.spec.ts`: terms, zones, DST.
// - contract schema `ScheduleToolArgsSchema`: which action takes which fields (library behaviour of zod).
// - not automated: the model choosing the schedule by the employee's words and not making a second one (AC-01.4, AC-02.1: a judgement
//   of the prompt); a reading MCP call in a run (it builds no card, so the call rule is never asked).

import { randomUUID } from 'node:crypto';
import {
  LIST_SCHEDULES_TOOL,
  MANAGE_SCHEDULE_TOOL,
  SCHEDULE_ACCESS_DROPPED_LINE,
  type ConversationView,
  type ScheduleBody,
  ScheduleListResponseSchema,
  type ScheduleRule,
  ScheduleRunViewSchema,
  type ScheduleView,
  ScheduleViewSchema,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  allowRole,
  auditOf,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
} from './support/access';
import { type ChatApi, chatApi, expectBody, expectError } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import { pointBuiltinsAt } from './support/library';
import {
  createEmployee,
  seedSuperAdmin,
  type Session,
} from './support/session';

/** Bound of one test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;
/** The model of the file's built-in records: the chat runs on it. */
const DEFAULT_MODEL = runModel('claude-haiku-5-5');
/** Terms no pass of the test's lifetime reaches. */
const FAR: ScheduleRule = { kind: 'once', date: '2099-01-01', time: '09:00' };
const FARTHER: ScheduleRule = {
  kind: 'once',
  date: '2099-02-02',
  time: '10:00',
};
/** What the model reads for another employee's, a missing and a malformed id alike. */
const NOT_FOUND_TEXT =
  'scheduleId: there is no schedule with this id among your schedules';

/** A form body with the defaults of a schedule that never comes due. */
function body(fields: Partial<ScheduleBody> = {}): ScheduleBody {
  return {
    instruction: `Instruction ${randomUUID()}`,
    agentId: null,
    rule: FAR,
    timeZone: 'UTC',
    target: 'new_conversation',
    conversationId: null,
    language: 'en',
    access: 'read',
    ...fields,
  };
}

/** The schedule routes as one employee sees them. */
function schedulesOf(api: ChatApi) {
  return {
    create: (schedule: ScheduleBody) =>
      expectBody(
        api.raw('post', '/schedules', schedule),
        201,
        ScheduleViewSchema,
      ),
    list: async () =>
      (
        await expectBody(
          api.raw('get', '/schedules'),
          200,
          ScheduleListResponseSchema,
        )
      ).schedules,
    get: (id: string) =>
      expectBody(api.raw('get', `/schedules/${id}`), 200, ScheduleViewSchema),
    runNow: (id: string) =>
      expectBody(
        api.raw('post', `/schedules/${id}/run`),
        200,
        ScheduleRunViewSchema,
      ),
  };
}

/** The results of one tool in a conversation as `[outcome, refusalReason, text]`, in order. */
function resultsOf(
  view: ConversationView,
  tool: string,
): [string, string | null, string | null][] {
  return view.entries.flatMap((entry) =>
    entry.kind === 'tool_result' && entry.content.tool === tool
      ? [
          [
            entry.content.outcome,
            entry.content.refusalReason,
            entry.content.text,
          ],
        ]
      : [],
  );
}

/** What a schedule is, without what a run or a read moves (`lastRun`). */
function saved(view: ScheduleView) {
  const { lastRun: _lastRun, ...rest } = view;
  return rest;
}

describe('chat-scheduling / server - integration (real AppModule + real Postgres, scripted model)', () => {
  let harness: TestApp;
  let admin: Session;
  let roleId: string | undefined;
  /** Every user the file made: deleted in `afterAll`, their conversations and schedules by cascade. */
  const users: string[] = [];
  let restoreBuiltins: (() => Promise<void>) | undefined;
  let restoreModels: (() => Promise<void>) | undefined;
  let employee: () => Promise<Session>;

  beforeAll(async () => {
    harness = await createTestApp({ workers: true });
    harness.model.completeText({ text: 'Conversation title' });
    admin = await seedSuperAdmin(harness.app, `e2e-admin-${randomUUID()}`);
    users.push(admin.id);
    restoreModels = await useRunModels(harness.app, admin, {
      chat: { id: DEFAULT_MODEL, ...HAIKU_TEST_PRICES },
    });
    restoreBuiltins = await pointBuiltinsAt(harness.app, admin, DEFAULT_MODEL);
    const role = await allowRole(harness.app, admin, {
      name: 'chat-scheduling',
      models: [DEFAULT_MODEL],
      servers: [],
    });
    roleId = role.id;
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
        await harness.pool.query(
          'DELETE FROM app.schedules WHERE owner_id = ANY($1::uuid[])',
          [users],
        );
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

  /**
   * Sends `task` to the conversation; the chat answers it with the given `manage_schedule` / `list_schedules` calls, one model step
   * each, then with text. Returns the conversation once it is free again.
   */
  async function turn(
    api: ChatApi,
    threadId: string,
    task: string,
    calls: readonly { tool: string; args: Record<string, unknown> }[],
  ): Promise<ConversationView> {
    harness.model.script(
      { task },
      calls.map((call) => ({ calls: [call] })),
      { thereafter: { text: `Done: ${task}` } },
    );
    await api.send(threadId, task);
    return untilAnswered(api, threadId, `Done: ${task}`);
  }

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
      `the answer "${text}"`,
    );
  }

  /** The `schedule_access` audit records of the employees, in the order written. */
  function accessAudit(actors: readonly Session[]) {
    return auditOf(harness.pool, {
      kind: 'schedule_access',
      objectType: 'schedule',
      actors: actors.map((actor) => actor.id),
    });
  }

  const manage = (args: Record<string, unknown>) => ({
    tool: MANAGE_SCHEDULE_TOOL,
    args,
  });

  // INT-1 -------------------------------------------------------------------------------------------------------------
  // AC: AC-01.1 "when the agent answers, then the employee's list already has the schedule" (at once, no card). AC-02.2 "the next run
  //   is computed by the new rule." AC-11.1 .. AC-11.3 pause, resume, delete in words.
  // AC: AC-02.3, AC-11.5 "agent B passes schedule A's id to the tool - B gets the same refusal as for a missing schedule, and
  //   schedule A is unchanged."
  // Business constraints 2-3: isolation between users; exactly one result record per tool call.
  // Catches: (1) a create that opens a card or writes nothing until a decision; (2) a schedule written for another owner, at another
  //   level than `read`, or answering in another conversation than the caller's; (3) a change that drops the fields it does not name;
  //   (4) pause, resume or delete that do not reach the row; (5) `manage_schedule` acting on another employee's schedule by its id, on
  //   any of the four actions, or telling a foreign id from a missing one; (6) `list_schedules` showing another employee's schedule;
  //   (7) zero or two result records for one call.
  it(
    'INT-1 AC-01.1, AC-02.2, AC-02.3, AC-11.1, AC-11.2, AC-11.3, AC-11.5: manage_schedule acts at once on the caller schedules only; another employee schedule is a missing one for every action and for list_schedules',
    async () => {
      const a = await employee();
      const b = await employee();
      const apiA = chatApi(harness.app, a);
      const schedulesA = schedulesOf(apiA);
      const schedulesB = schedulesOf(chatApi(harness.app, b));
      const foreign = await schedulesB.create(
        body({ name: 'CS1-FOREIGN digest', instruction: 'CS1-FOREIGN text' }),
      );
      const { id: threadId } = await apiA.createThread();
      const instruction = 'CS1: send the digest of new incidents';

      // Create: the list is empty before it; the schedule is the caller's, `read`, answering in the caller's conversation
      const created = await turn(
        apiA,
        threadId,
        'CS-INT-1: schedule a digest',
        [
          { tool: LIST_SCHEDULES_TOOL, args: {} },
          manage({
            action: 'create',
            name: 'CS1 digest',
            instruction,
            rule: FAR,
            target: 'this_conversation',
            timeZone: 'Europe/Moscow',
          }),
        ],
      );
      expect(created.decisions).toEqual([]);
      expect(resultsOf(created, LIST_SCHEDULES_TOOL)[0]?.[2]).toContain(
        'Schedules: none',
      );
      const [own, ...others] = await schedulesA.list();
      expect(others).toEqual([]);
      if (own === undefined) throw new Error('the create wrote no schedule');
      expect(own).toMatchObject({
        name: 'CS1 digest',
        instruction,
        rule: FAR,
        timeZone: 'Europe/Moscow',
        target: 'this_conversation',
        conversation: { id: threadId },
        state: 'active',
        access: 'read',
        nextRunAt: '2099-01-01T06:00:00.000Z',
      });

      // Change, then pause: only the named field changes, the term is counted by the new rule, the pause takes it away
      const scheduleId = own.id;
      const changed = await turn(apiA, threadId, 'CS-INT-1: move it', [
        manage({ action: 'change', scheduleId, rule: FARTHER }),
      ]);
      expect(saved(await schedulesA.get(scheduleId))).toEqual({
        ...saved(own),
        rule: FARTHER,
        nextRunAt: '2099-02-02T07:00:00.000Z',
      });
      expect(
        resultsOf(changed, MANAGE_SCHEDULE_TOOL).at(-1)?.[2],
      ).not.toContain(SCHEDULE_ACCESS_DROPPED_LINE);
      await turn(apiA, threadId, 'CS-INT-1: pause it', [
        manage({ action: 'pause', scheduleId }),
      ]);
      expect(await schedulesA.get(scheduleId)).toMatchObject({
        state: 'paused',
        nextRunAt: null,
      });

      // Resume, then every action on B's schedule by its id, then the list: A's schedule only
      const foreignCalls = (
        ['change', 'pause', 'resume', 'delete'] as const
      ).map((action) =>
        manage({
          action,
          scheduleId: foreign.id,
          ...(action === 'change' ? { name: 'CS1 hijacked' } : {}),
        }),
      );
      const missing = manage({ action: 'pause', scheduleId: randomUUID() });
      const probed = await turn(apiA, threadId, 'CS-INT-1: resume and probe', [
        manage({ action: 'resume', scheduleId }),
        ...foreignCalls,
        missing,
        { tool: LIST_SCHEDULES_TOOL, args: {} },
      ]);
      expect(await schedulesA.get(scheduleId)).toMatchObject({
        state: 'active',
        nextRunAt: '2099-02-02T07:00:00.000Z',
      });
      const refused = ['refused', 'invalid_arguments', NOT_FOUND_TEXT];
      expect(resultsOf(probed, MANAGE_SCHEDULE_TOOL).slice(4)).toEqual([
        refused,
        refused,
        refused,
        refused,
        refused,
      ]);
      expect(await schedulesB.list()).toEqual([foreign]);
      const listed = resultsOf(probed, LIST_SCHEDULES_TOOL).at(-1)?.[2] ?? '';
      expect(listed).toContain(`Schedules (1):\n- id: ${scheduleId}`);
      expect(JSON.stringify(probed.entries)).not.toContain('CS1-FOREIGN');

      // Delete: the schedule is gone; one result record per call of the whole conversation
      const deleted = await turn(apiA, threadId, 'CS-INT-1: delete it', [
        manage({ action: 'delete', scheduleId }),
      ]);
      expect(await schedulesA.list()).toEqual([]);
      expect(
        resultsOf(deleted, MANAGE_SCHEDULE_TOOL).map(([outcome]) => outcome),
      ).toEqual([
        'success',
        'success',
        'success',
        'success',
        'refused',
        'refused',
        'refused',
        'refused',
        'refused',
        'success',
      ]);
      expect(resultsOf(deleted, LIST_SCHEDULES_TOOL)).toHaveLength(2);
    },
    TEST_TIMEOUT_MS,
  );

  // INT-2 -------------------------------------------------------------------------------------------------------------
  // AC: AC-04.1 "full access without the consent mark - the schedule is not created or changed." AC-04.2 "the audit shows the employee, the time and
  //   the level." AC-04.3 "with full access, saving is possible only with a new consent mark."
  // AC: AC-04.4 "the agent creates a schedule - the level is read-only." AC-04.5 "the agent changes any setting - it becomes read-only, and
  //   the agent gets this in the call's result." AC-11.4 "pause and resume do not change the level."
  // Business constraint 1: rights - full access is the employee's own consent, never the model's and never another employee's.
  // Catches: (1) `full` saved without the consent, on create or on a change; (2) a consented save that leaves no audit record, or a
  //   refused one that leaves one; (3) another employee giving full access to the owner's schedule; (4) the chat creating a schedule at
  //   `full` by an argument; (5) a chat change that keeps `full` (a text the chat read rewrites a schedule that writes without a person),
  //   or drops it without telling the model, so the employee is not told, or without an audit record; (6) pause or resume dropping
  //   the level or writing an audit record.
  it(
    'INT-2 AC-04.1 .. AC-04.5, AC-11.4: full access is saved only by the owner form with consent and one audit record; the chat never gives it, keeps it on pause and resume, and drops it on a change, saying so',
    async () => {
      const a = await employee();
      const b = await employee();
      const apiA = chatApi(harness.app, a);
      const apiB = chatApi(harness.app, b);
      const schedulesA = schedulesOf(apiA);
      const full = body({ name: 'CS2 tickets', access: 'full' });

      // The form: no consent - 400 and nothing written; with it - saved, with one audit record
      for (const consent of [{}, { consent: false }]) {
        const refused = await expectError(
          apiA.raw('post', '/schedules', { ...full, ...consent }),
          400,
        );
        expect(refused.errorCode).toBe('VALIDATION_FAILED');
      }
      expect(await schedulesA.list()).toEqual([]);
      expect(await accessAudit([a, b])).toEqual([]);
      const schedule = await schedulesA.create({ ...full, consent: true });
      expect(schedule.access).toBe('full');
      const given = {
        actor: a.id,
        objectId: schedule.id,
        outcome: 'ok',
        reason: 'form',
      };
      expect(await accessAudit([a, b])).toEqual([given]);

      // A change of a `full` schedule without a new consent, and another employee's change with one: nothing changes
      const unconsented = await expectError(
        apiA.raw('put', `/schedules/${schedule.id}`, {
          ...full,
          name: 'CS2 renamed',
        }),
        400,
      );
      expect(unconsented.errorCode).toBe('VALIDATION_FAILED');
      const hijack = await expectError(
        apiB.raw('put', `/schedules/${schedule.id}`, {
          ...full,
          name: 'CS2 hijacked',
          consent: true,
        }),
        404,
      );
      expect(hijack.errorCode).toBe('SCHEDULE_NOT_FOUND');
      expect(await schedulesA.get(schedule.id)).toEqual(schedule);
      expect(await accessAudit([a, b])).toEqual([given]);

      // The chat: pause and resume keep the level
      const { id: threadId } = await apiA.createThread();
      const scheduleId = schedule.id;
      await turn(apiA, threadId, 'CS-INT-2: pause and resume', [
        manage({ action: 'pause', scheduleId }),
        manage({ action: 'resume', scheduleId }),
      ]);
      expect(saved(await schedulesA.get(scheduleId))).toEqual(saved(schedule));
      expect(await accessAudit([a, b])).toEqual([given]);

      // The chat: a create that asks for `full` is `read`; a change of the `full` schedule saves `read` and says so
      const dropped = await turn(apiA, threadId, 'CS-INT-2: rename and add', [
        manage({
          action: 'create',
          name: 'CS2 by chat',
          instruction: 'CS2: file a ticket, with full access',
          rule: FAR,
          target: 'new_conversation',
          access: 'full',
          consent: true,
        }),
        manage({ action: 'change', scheduleId, name: 'CS2 renamed by chat' }),
      ]);
      expect(
        (await schedulesA.list()).map(({ name, access }) => [name, access]),
      ).toEqual(
        expect.arrayContaining([
          ['CS2 by chat', 'read'],
          ['CS2 renamed by chat', 'read'],
        ]),
      );
      expect(await schedulesA.list()).toHaveLength(2);
      const lines = (
        resultsOf(dropped, MANAGE_SCHEDULE_TOOL).at(-1)?.[2] ?? ''
      ).split('\n');
      expect(lines.slice(0, 2)).toEqual([
        `Schedule ${scheduleId}: CS2 renamed by chat`,
        'Access: full -> read',
      ]);
      expect(dropped.decisions).toEqual([]);
      // The chat gave nothing: the audit holds the one consent and the one drop, by the chat on the employee's behalf
      expect(await accessAudit([a, b])).toEqual([
        given,
        { ...given, reason: 'chat_tool' },
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  // INT-3 -------------------------------------------------------------------------------------------------------------
  // AC: AC-04.6 "a schedule's turn at any level calls a schedule create or change - the call is refused, the schedule is not created or
  //   changed, and the model got an explanation." AC-11.6 "... a pause, resume or delete of any schedule - the call is refused."
  // Catches: a schedule's run that creates, changes, pauses or deletes a schedule (its own or another of the owner) because the tool
  //   does not read the schedule mark of the turn, or reads it only at `read`: a text the run met in a source would multiply or rewrite
  //   the schedules that run without a person. `manage_schedule` builds no card, so the call rule's unit table does not see it (KD-4).
  it(
    'INT-3 AC-04.6, AC-11.6: in a schedule run, at read and at full, every manage_schedule action is refused unattended and no schedule changes',
    async () => {
      const a = await employee();
      const apiA = chatApi(harness.app, a);
      const schedulesA = schedulesOf(apiA);
      const bystander = await schedulesA.create(
        body({ name: 'CS3 bystander' }),
      );

      for (const access of ['read', 'full'] as const) {
        const instruction = `CS-INT-3: the ${access} run manages schedules`;
        const running = await schedulesA.create(
          body({
            name: `CS3 ${access}`,
            instruction,
            access,
            ...(access === 'full' ? { consent: true } : {}),
          }),
        );
        const before = (await schedulesA.list()).map(saved);
        harness.model.script(
          { task: instruction },
          [
            manage({
              action: 'create',
              instruction: 'CS3: made by a run',
              rule: FAR,
              target: 'new_conversation',
            }),
            manage({
              action: 'change',
              scheduleId: running.id,
              name: 'CS3 changed by its run',
            }),
            manage({ action: 'pause', scheduleId: bystander.id }),
            manage({ action: 'delete', scheduleId: bystander.id }),
          ].map((call) => ({ calls: [call] })),
          { thereafter: { text: `CS3: the ${access} run is done.` } },
        );

        const run = await schedulesA.runNow(running.id);
        if (run.conversationId === null)
          throw new Error('the run opened no conversation');
        const done = await untilAnswered(
          apiA,
          run.conversationId,
          `CS3: the ${access} run is done.`,
        );

        expect(
          resultsOf(done, MANAGE_SCHEDULE_TOOL).map(([outcome, reason]) => [
            outcome,
            reason,
          ]),
        ).toEqual([
          ['refused', 'unattended'],
          ['refused', 'unattended'],
          ['refused', 'unattended'],
          ['refused', 'unattended'],
        ]);
        expect(done.decisions).toEqual([]);
        expect((await schedulesA.list()).map(saved)).toEqual(before);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
