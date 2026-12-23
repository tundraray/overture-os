// agent-guidance / server - API integration (real AppModule + real Postgres, workers on, scripted model)
// Design Doc: docs/features/agent-guidance/design-server.md (v1.2), KD-1 .. KD-8, Flows 1, 3, 4, 5, Contract Definitions.
// PRD: docs/features/agent-guidance/prd.md (v1.2) FR-01, FR-03, FR-04, FR-05, FR-06, FR-07; NFR-02.
// Test type: Integration, run by `pnpm --filter api test:e2e` (never in the default `vitest run`).
// Run only against a test database (DATABASE_URL): this config migrates it on load.
//
// Harness, naming and isolation as in `runtime-fixes-send.int.e2e-spec.ts`: `createTestApp({ workers: true })`, unique users and
// conversations per test, no sleeps (synchronise on rows and the scripted model's calls). The API is the lowest level that holds these
// defects: `set_personal_instructions`, the library behind `read_skill` and the decision route are wired in `apps/api`.
//
// Budget: Integration 5 of 5, E2E 0. INT-4 is the skills isolation of plugins design-skills.md (Tests) on the real library.
// INT-5 is the main path of the chat's `present` of generative-ui design.md (Tests); its schema rules and its place in the chat's
// declaration are unit rows in `packages/contracts` and `packages/agents`.
//
// Proven elsewhere and not repeated here:
// - unit, `packages/agents/src/agent/rules/call-rule.spec.ts`: in a schedule's run a question card is sent without asking and a card of any other
//   non-changing kind (so `identity.instructions`) is refused `unattended` (AC-02.1, AC-04.9).
// - `agent-platform-chat.int.e2e-spec.ts` INT-4: another user does not see or count the owner's open cards and gets
//   `DECISION_NOT_FOUND` for a plain decision; INT-1 and INT-2 here add the bodies with `args` and `answers`, which take another path.
// - contract schemas: the limits of a question, an answer and an instruction (library behaviour of zod).
// - unit, `packages/agents`: `read-skill.spec.ts` (a part by name, an unknown part, a chip, `<plugin>:<name>`, the preload's name),
//   `skill-block.spec.ts` (script tools only after a read, a preload outside the list), `chat-listing.spec.ts` (the flag of the
//   catalogue), `tool-declaration.spec.ts` (the catalogue of every session kind, the subagent's included).
// - not automated: the compaction call gets no instruction block - two literal `null`s in `compaction-step.ts`, and the owner parked the
//   question whether it should (design Open Questions); the training tree's `ask_user` (the existing `sendUnasked` path).

import { randomUUID } from 'node:crypto';
import {
  AGENTS_QUESTION_CONFIRMATION,
  AnswersInvalidErrorSchema,
  ASK_USER_TOOL,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  INSTRUCTIONS_MAX_LENGTH,
  OrganisationInstructionsSchema,
  PRESENT_TOOL,
  READ_SKILL_TOOL,
  SET_PERSONAL_INSTRUCTIONS_TOOL,
  type AgentPageView,
  type Confirmation,
  type ConversationView,
  type CreateRecordBody,
  type SkillContent,
} from '@overture-os/contracts';
import { skillScriptToolName } from '@overture-os/agents';
import { toldState } from '@overture-os/agents/testing';
import { waitFor } from '@overture-os/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  allowRole,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
} from './support/access';
import { type ChatApi, chatApi, expectBody, expectError } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  agentBody,
  copyIntoPlugin,
  createPlugin,
  createRecord,
  getRecord,
  pluginName,
  pointBuiltinsAt,
  putRecord,
  recordName,
  releasePlugin,
  setPluginAudience,
  setPluginEnabled,
  setRoleRights,
} from './support/library';
import {
  apiRequest,
  createUser,
  seedSuperAdmin,
  type Session,
} from './support/session';

/** Bound of one test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;
/** The model of the file's built-in records: the chat and its agents run on it. */
const DEFAULT_MODEL = runModel('claude-haiku-5-5');
/** The lines the step puts before the two instruction texts (KD-3). */
const ORGANISATION_HEADING =
  "Instructions from your organisation's administrator, for every agent:";
const PERSONAL_HEADING = 'Instructions from the user you work for:';

/** The body of a skill record, auto-invocation on. */
function skillBody(
  name: string,
  content: Partial<SkillContent> & Pick<SkillContent, 'text'>,
): CreateRecordBody {
  return {
    kind: 'skill',
    name,
    description: `Description: ${name}`,
    content: { parts: [], scripts: [], ...content },
    offerInChat: true,
  };
}

/** The results of one tool in a view as `[outcome, refusalReason, text]`, in order. */
function resultsOf(
  view: ConversationView | AgentPageView,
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

/** Waits for the conversation's open card of `kind` and returns it. */
async function openCard(
  api: ChatApi,
  threadId: string,
  kind: string,
): Promise<Confirmation> {
  const view = await waitFor(
    () => api.history(threadId),
    (read) =>
      read.decisions.some(
        (decision) => decision.kind === kind && decision.status === 'open',
      ),
    `an open ${kind} card`,
  );
  const card = view.decisions.find(
    (decision) => decision.kind === kind && decision.status === 'open',
  );
  if (card === undefined) throw new Error(`no open ${kind} card`);
  return card;
}

/** Waits until the chat is free and its last entry is the answer `text`. */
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

describe('agent-guidance / server - integration (real AppModule + real Postgres, scripted model)', () => {
  let harness: TestApp;
  let admin: Session;
  let roleId: string | undefined;
  /** The role whose members lead plugins (INT-4). */
  let leadRoleId: string | undefined;
  /** Every user the file made: deleted in `afterAll`, their conversations and records by cascade. */
  const users: string[] = [];
  let restoreBuiltins: (() => Promise<void>) | undefined;
  let restoreModels: (() => Promise<void>) | undefined;
  let user: () => Promise<Session>;
  /** A user who also leads plugins. */
  let lead: () => Promise<Session>;

  beforeAll(async () => {
    // The log is kept for INT-1: the personal instruction must not reach it.
    harness = await createTestApp({ workers: true, captureLog: true });
    harness.model.completeText({ text: 'Conversation title' });
    admin = await seedSuperAdmin(harness.app, `e2e-admin-${randomUUID()}`);
    users.push(admin.id);
    restoreModels = await useRunModels(harness.app, admin, {
      chat: { id: DEFAULT_MODEL, ...HAIKU_TEST_PRICES },
    });
    restoreBuiltins = await pointBuiltinsAt(harness.app, admin, DEFAULT_MODEL);
    const role = await allowRole(harness.app, admin, {
      name: 'guidance',
      models: [DEFAULT_MODEL],
      servers: [],
    });
    roleId = role.id;
    user = async () => {
      const session = await createUser(harness.app, admin);
      users.push(session.id);
      await role.add(session);
      return session;
    };
    const leads = await allowRole(harness.app, admin, {
      name: 'guidance-leads',
      models: [DEFAULT_MODEL],
      servers: [],
    });
    leadRoleId = leads.id;
    await setRoleRights(harness.app, admin, leads.id, { managePlugins: true });
    lead = async () => {
      const session = await user();
      await leads.add(session);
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
          roles: [roleId, leadRoleId].flatMap((id) =>
            id === undefined ? [] : [id],
          ),
          users,
        });
      }
    } finally {
      await harness.close();
    }
  }, TEST_TIMEOUT_MS);

  /** The user's stored personal instruction, read by the test's own query. */
  async function instructionsOf(userId: string): Promise<string | undefined> {
    const { rows } = await harness.pool.query<{ instructions: string }>(
      'SELECT instructions FROM app.identity_users WHERE id = $1',
      [userId],
    );
    return rows[0]?.instructions;
  }

  /** Writes a personal instruction straight into the user's row: the given of a test that only reads it. */
  async function seedInstructions(userId: string, text: string): Promise<void> {
    await harness.pool.query(
      'UPDATE app.identity_users SET instructions = $2 WHERE id = $1',
      [userId, text],
    );
  }

  // INT-1 -------------------------------------------------------------------------------------------------------------
  // AC: AC-04.6 the text is saved with the user's edits only after the confirmation; a declined card changes nothing.
  // AC: AC-04.8 the tool writes only the calling user's text. AC-04.3 the text reaches neither the call's audit nor the log.
  // AC: AC-04.4 an edited text that fails the schema is 400 and the card stays open. AC-04.7 from the next step the block carries the saved text.
  // Business constraints 1-3: rights, isolation between users, exactly one audit record per tool call.
  // Catches: (1) the text saved when the model calls the tool, before or without the user's approval; (2) the model's proposal saved
  //   instead of the text the user edited; (3) another user approving the card with a text of his own (the decision's `args` path
  //   reads the question before the owner check of a plain decision); (4) a write into another user's row; (5) the instruction text
  //   copied into the result the model reads, the audit table or the log; (6) zero or two result records for one call; (7) a saved text
  //   that does not reach the chat's next model call.
  // The call's arguments stay in the user's own conversation history (the answer, the decision and the result record), as the card does.
  it(
    'INT-1 AC-04.3, AC-04.4, AC-04.6, AC-04.7, AC-04.8: a personal instruction is saved only by the owner approval, as edited, into the caller row only, with one result record per call that carries no text',
    async () => {
      const a = await user();
      const b = await user();
      const apiA = chatApi(harness.app, a);
      const apiB = chatApi(harness.app, b);
      await seedInstructions(b.id, 'AG1-B: answer in German');
      const declined = 'AG1-SECRET proposal one: always answer briefly';
      const proposed = 'AG1-SECRET proposal two: answer in Russian';
      const edited = 'AG1-SECRET edited by the user: answer in English';
      const firstTask = 'AG-INT-1: remember that I like short answers';
      const secondTask = 'AG-INT-1: remember my language';
      const first = harness.model.script(
        { task: firstTask },
        [
          {
            calls: [
              {
                tool: SET_PERSONAL_INSTRUCTIONS_TOOL,
                args: { text: declined },
              },
            ],
          },
        ],
        { thereafter: { text: 'Not saved.' } },
      );
      const second = harness.model.script(
        { task: secondTask },
        [
          {
            calls: [
              {
                tool: SET_PERSONAL_INSTRUCTIONS_TOOL,
                args: { text: proposed },
              },
            ],
          },
        ],
        { thereafter: { text: 'Saved.' } },
      );
      const { id: threadId } = await apiA.createThread();

      // The first card: shown with the proposal, nothing saved; another user cannot decide it; the owner declines
      await apiA.send(threadId, firstTask);
      const firstCard = await openCard(
        apiA,
        threadId,
        IDENTITY_INSTRUCTIONS_CONFIRMATION,
      );
      expect(firstCard.content).toEqual({ text: declined });
      expect(await instructionsOf(a.id)).toBe('');
      const hijack = await expectError(
        apiB.raw('post', `/decisions/${firstCard.decisionId}`, {
          approve: true,
          args: { text: 'AG1-SECRET written by another user' },
        }),
        404,
      );
      expect(hijack.errorCode).toBe('DECISION_NOT_FOUND');
      expect(
        await apiA.decide(firstCard.decisionId, { approve: false }),
      ).toEqual({ outcome: 'resolved' });
      await untilAnswered(apiA, threadId, 'Not saved.');
      expect(await instructionsOf(a.id)).toBe('');

      // The second card: a too long edit is refused and leaves it open; the approved edit is what is saved
      await apiA.send(threadId, secondTask);
      const secondCard = await openCard(
        apiA,
        threadId,
        IDENTITY_INSTRUCTIONS_CONFIRMATION,
      );
      const tooLong = await expectError(
        apiA.raw('post', `/decisions/${secondCard.decisionId}`, {
          approve: true,
          args: { text: 'x'.repeat(INSTRUCTIONS_MAX_LENGTH + 1) },
        }),
        400,
      );
      expect(tooLong.errorCode).toBe('INVALID_ARGUMENTS');
      expect(await instructionsOf(a.id)).toBe('');
      expect(
        await apiA.decide(secondCard.decisionId, {
          approve: true,
          args: { text: edited },
        }),
      ).toEqual({ outcome: 'resolved' });
      const saved = await untilAnswered(apiA, threadId, 'Saved.');
      expect(await instructionsOf(a.id)).toBe(edited);
      expect(await instructionsOf(b.id)).toBe('AG1-B: answer in German');

      // One result per call, and what the result tells the model is the outcome and the length, not the text
      expect(resultsOf(saved, SET_PERSONAL_INSTRUCTIONS_TOOL)).toEqual([
        ['rejected', null, null],
        [
          'success',
          null,
          `Saved: the personal instruction is now ${edited.length} characters long.`,
        ],
      ]);
      // Neither the audit table nor the log (it goes to Sentry) holds any of the three texts
      const { rows: audited } = await harness.pool.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM app.audit_events e WHERE row_to_json(e)::text LIKE '%AG1-SECRET%'`,
      );
      expect(audited).toEqual([{ count: 0 }]);
      expect(
        harness.log.some((line) =>
          line.includes('personal instructions set by the chat'),
        ),
      ).toBe(true);
      expect(harness.log.filter((line) => line.includes('AG1-SECRET'))).toEqual(
        [],
      );

      // The declined proposal never reached a prompt; the saved text is in the chat's next call
      expect(
        first.calls.filter((call) => toldState(call).includes('AG1-SECRET')),
      ).toEqual([]);
      expect(second.calls.map(toldState).at(-1)).toContain(
        `${PERSONAL_HEADING}\n${edited}`,
      );
    },
    TEST_TIMEOUT_MS,
  );

  // INT-2 -------------------------------------------------------------------------------------------------------------
  // AC: AC-01.1 the agent's question reaches the user as a card with the form. AC-01.2 the answers reach the model as the call's result.
  // AC: AC-01.3 the model learns what the user left unanswered. chat-forms AC-01.4, KD-2 answers that fail the form's check are 400
  //   VALIDATION_FAILED with the violations by id, the card stays open. NFR-02 isolation. AC-01.6 the call is audited like any tool.
  // Catches: (1) a question that opens no card, or a card without the questions; (2) answers that never reach the model, or reach it for the
  //   wrong question; (3) a skipped card told to the model as "nobody can answer" (or the reverse), so it cannot tell a silent user from
  //   an unattended run; (4) answers that do not fit the questions accepted, or closing the card with the error; (5) another user
  //   answering the owner's question; (6) zero or two result records for one question call.
  it(
    'INT-2 AC-01.1, AC-01.2, AC-01.3, AC-01.6, chat-forms AC-01.4: a question waits as a card of its owner, wrong answers leave it open with violations by id, the answers or the skip reach the model',
    async () => {
      const a = await user();
      const b = await user();
      const apiA = chatApi(harness.app, a);
      const apiB = chatApi(harness.app, b);
      const steps = [
        {
          kind: 'choice',
          id: 'period',
          header: 'Period',
          question: 'Which period should the report cover?',
          options: [
            { label: 'Week', description: 'The last seven days' },
            { label: 'Month', description: 'The last calendar month' },
          ],
        },
        {
          kind: 'choice',
          id: 'parts',
          header: 'Parts',
          question: 'Which parts do you need?',
          multiSelect: true,
          options: [
            { label: 'Tables', description: 'Numbers by day' },
            { label: 'Charts', description: 'Trends as pictures' },
            { label: 'Text', description: 'A written summary' },
          ],
        },
      ];
      const askTask = 'AG-INT-2: build me a report';
      const skipTask = 'AG-INT-2: and one more report';
      const asking = harness.model.script(
        { task: askTask },
        [{ calls: [{ tool: ASK_USER_TOOL, args: { steps } }] }],
        { thereafter: { text: 'Report built.' } },
      );
      const skipping = harness.model.script(
        { task: skipTask },
        [
          {
            calls: [
              {
                tool: ASK_USER_TOOL,
                args: { steps: steps.slice(0, 1) },
              },
            ],
          },
        ],
        { thereafter: { text: 'Second report built.' } },
      );
      const answers = {
        values: { period: ['Month'], parts: ['Tables', 'Charts'] },
        other: { parts: 'Also the totals' },
      };
      const { id: threadId } = await apiA.createThread();

      // The card carries the form and the conversation waits for its owner
      await apiA.send(threadId, askTask);
      const card = await openCard(apiA, threadId, AGENTS_QUESTION_CONFIRMATION);
      expect(card.content).toMatchObject({ steps });
      expect((await apiA.awaiting()).count).toBe(1);

      // Another user's answers are a missing decision; the owner's wrong answers are 400; the card stays open
      const foreign = await expectError(
        apiB.raw('post', `/decisions/${card.decisionId}`, {
          approve: true,
          answers,
        }),
        404,
      );
      expect(foreign.errorCode).toBe('DECISION_NOT_FOUND');
      const refused = await expectBody(
        apiA.raw('post', `/decisions/${card.decisionId}`, {
          approve: true,
          answers: { values: { city: 'Paris' }, other: {} },
        }),
        400,
        AnswersInvalidErrorSchema,
      );
      expect(refused.violations).toEqual([{ id: 'city', kind: 'unknown_id' }]);
      expect(
        (await openCard(apiA, threadId, AGENTS_QUESTION_CONFIRMATION))
          .decisionId,
      ).toBe(card.decisionId);
      expect(asking.calls).toHaveLength(1);

      // The owner answers: the run goes on with the answers, each under its question
      expect(
        await apiA.decide(card.decisionId, { approve: true, answers }),
      ).toEqual({ outcome: 'resolved' });
      const answered = await untilAnswered(apiA, threadId, 'Report built.');
      const answeredInput = JSON.stringify(asking.calls.at(-1)?.messages);
      expect(answeredInput).toContain(
        '1. Period: Which period should the report cover?\\nAnswer: Month',
      );
      expect(answeredInput).toContain(
        '2. Parts: Which parts do you need?\\nAnswer: Tables; Charts; own answer: Also the totals',
      );
      expect(
        answered.decisions.find(
          (decision) => decision.decisionId === card.decisionId,
        )?.resolution?.answers,
      ).toEqual(answers);

      // The owner skips the next card: the model reads "no answer", not "nobody can answer"
      await apiA.send(threadId, skipTask);
      const skipped = await openCard(
        apiA,
        threadId,
        AGENTS_QUESTION_CONFIRMATION,
      );
      expect(await apiA.decide(skipped.decisionId, { approve: true })).toEqual({
        outcome: 'resolved',
      });
      const done = await untilAnswered(apiA, threadId, 'Second report built.');
      const skippedInput = JSON.stringify(skipping.calls.at(-1)?.messages);
      expect(skippedInput).toContain(
        '1. Period: Which period should the report cover?\\nAnswer: no answer',
      );
      expect(skippedInput).not.toContain('Nobody can answer');
      expect(
        done.decisions.find(
          (decision) => decision.decisionId === skipped.decisionId,
        )?.resolution,
      ).not.toHaveProperty('answers');

      // One result record per question call
      expect(
        resultsOf(done, ASK_USER_TOOL).map(([outcome]) => outcome),
      ).toEqual(['success', 'success']);
    },
    TEST_TIMEOUT_MS,
  );

  // INT-3 -------------------------------------------------------------------------------------------------------------
  // AC: AC-03.1 every agent gets the organisation's text from the next step. AC-03.3, AC-03.4 only the administrator changes the text.
  // AC: AC-04.1 the user's agent gets the personal text. AC-04.2 an agent gets the text of the one it works for. NFR-02 isolation.
  // Catches: (1) a plain user writing or reading the organisation's instruction; (2) an instruction block that never reaches the model
  //   call of the chat or of the agent it started; (3) one user's personal text in another user's prompt (the owner of the block
  //   taken from anything but the task's owner).
  it(
    'INT-3 AC-03.1, AC-03.4, AC-04.1, AC-04.2: only an administrator writes the organisation instruction; it and the task owner personal text reach every model call, another user text never',
    async () => {
      const a = await user();
      const b = await user();
      const apiA = chatApi(harness.app, a);
      const apiB = chatApi(harness.app, b);
      const organisation = `AG3-ORG ${randomUUID()}: cite the source of every number`;
      const personalA = 'AG3-PERSONAL-A: call me Anna';
      const personalB = 'AG3-PERSONAL-B: call me Boris';
      await seedInstructions(a.id, personalA);
      await seedInstructions(b.id, personalB);
      const readOrganisation = () =>
        expectBody(
          apiRequest(harness.app, admin, 'get', '/admin/instructions'),
          200,
          OrganisationInstructionsSchema,
        );
      const before = await readOrganisation();
      try {
        // The administrator writes the text; a plain user can neither read nor replace it
        await expectBody(
          apiRequest(harness.app, admin, 'put', '/admin/instructions', {
            text: organisation,
          }),
          200,
          OrganisationInstructionsSchema,
        );
        for (const refused of [
          apiA.raw('get', '/admin/instructions'),
          apiA.raw('put', '/admin/instructions', { text: 'AG3 hijacked' }),
        ])
          expect((await expectError(refused, 403)).errorCode).toBe(
            'ADMIN_REQUIRED',
          );
        expect((await readOrganisation()).text).toBe(organisation);

        const rootTask = 'AG-INT-3: A starts a helper';
        const helperTask = 'AG-INT-3: the helper assignment of A';
        const ownTask = 'AG-INT-3: B asks something';
        const rootOfA = harness.model.script(
          { task: rootTask },
          [
            {
              calls: [
                {
                  tool: 'start_agent',
                  args: {
                    agent: 'general-purpose',
                    description: 'AG3 helper',
                    prompt: helperTask,
                  },
                },
              ],
            },
          ],
          { thereafter: { text: 'A noted.' } },
        );
        const helperOfA = harness.model.script({ task: helperTask }, [], {
          thereafter: { text: 'Helper done.' },
        });
        const rootOfB = harness.model.script({ task: ownTask }, [], {
          thereafter: { text: 'B answered.' },
        });
        const { id: threadA } = await apiA.createThread();
        await apiA.send(threadA, rootTask);
        const { id: threadB } = await apiB.createThread();
        await apiB.send(threadB, ownTask);
        await waitFor(
          () => apiA.history(threadA),
          (view) =>
            view.chat.status === 'idle' &&
            view.entries.some((entry) => entry.kind === 'child_report') &&
            view.entries.at(-1)?.kind === 'model_answer',
          "A's chat after the helper's report",
        );
        await untilAnswered(apiB, threadB, 'B answered.');

        const promptsOfA = [...rootOfA.calls, ...helperOfA.calls].map(
          toldState,
        );
        // The chat's two calls and the helper's one
        expect(promptsOfA.length).toBeGreaterThanOrEqual(3);
        expect(helperOfA.calls.length).toBeGreaterThanOrEqual(1);
        for (const prompt of promptsOfA) {
          expect(prompt).toContain(`${ORGANISATION_HEADING}\n${organisation}`);
          expect(prompt).toContain(`${PERSONAL_HEADING}\n${personalA}`);
          expect(prompt).not.toContain('AG3-PERSONAL-B');
        }
        const promptsOfB = rootOfB.calls.map(toldState);
        expect(promptsOfB.length).toBeGreaterThanOrEqual(1);
        for (const prompt of promptsOfB) {
          expect(prompt).toContain(`${ORGANISATION_HEADING}\n${organisation}`);
          expect(prompt).toContain(`${PERSONAL_HEADING}\n${personalB}`);
          expect(prompt).not.toContain('AG3-PERSONAL-A');
        }
      } finally {
        await expectBody(
          apiRequest(harness.app, admin, 'put', '/admin/instructions', {
            text: before.text,
          }),
          200,
          OrganisationInstructionsSchema,
        );
      }
    },
    TEST_TIMEOUT_MS,
  );

  /** The logger records of the app with this message, parsed from the captured console lines. */
  function logged(message: string): Record<string, unknown>[] {
    return harness.log.flatMap((line) => {
      try {
        const record = JSON.parse(line) as {
          message?: unknown;
          fields?: Record<string, unknown>;
        };
        return record.message === message ? [record.fields ?? {}] : [];
      } catch {
        return [];
      }
    });
  }

  // INT-4 -------------------------------------------------------------------------------------------------------------
  // AC (plugins design-skills.md, Tests: isolation; prd AC-01.1, AC-01.2, AC-04.1, AC-04.3; agent-guidance DC-3, DC-4): the chat and
  //   an agent read a skill of the user's own list and are refused a colleague's private one; the catalogue names only the list's
  //   skills; a skill's script is a tool from the step after its read and runs; a colleague's private skill cannot be attached by id;
  //   a skill's name starts no skill; a plugin's agent starts by `<plugin>:<name>`, and the skill it preloads that left the plugin is
  //   skipped with a log line, its text never read for the recipient.
  // Catches: (1) `read_skill` or the catalogue reading past the task owner's list (a colleague's private skill, in the chat or an agent);
  //   (2) a foreign skill attached to one's own agent by id; (3) a preload read by id past the list - through a colleague's agent shared
  //   in a plugin; (4) the script tool of a read skill not wired to the run; (5) a skill's text run as an agent's prompt; (6) a plugin's
  //   agent not reachable by its list name. Reading a part, a skill with auto-invocation off and its chip are rows of `read-skill.spec.ts`
  //   and `chat-listing.spec.ts`; the script offer before and after a read is a row of `skill-block.spec.ts`.
  it(
    'INT-4 skills: read_skill, the catalogue and the preload follow the owner list in the chat, an agent and a plugin agent; a foreign skill is neither read nor attached',
    async () => {
      const a = await user();
      const b = await user();
      const leader = await lead();
      const apiA = chatApi(harness.app, a);

      const ownText = 'AG4 own procedure: first check the totals, then answer';
      const ownSkill = await createRecord(
        harness.app,
        a,
        skillBody(recordName('AG4 own skill'), {
          text: ownText,
          scripts: [
            {
              name: 'sum',
              description: 'Adds the totals',
              inputFields: [],
              outputFields: null,
              code: 'return "AG4 script ran";',
              class: 'read',
            },
          ],
        }),
      );
      const foreignSkill = await createRecord(
        harness.app,
        b,
        skillBody(recordName('AG4 foreign skill'), {
          text: 'AG4-FOREIGN-SECRET steps',
        }),
      );
      const skilled = await createRecord(
        harness.app,
        a,
        agentBody(recordName('AG4 skilled agent'), { model: DEFAULT_MODEL }),
      );

      // DC-4: a colleague's private skill cannot be attached by its id
      const unseen = await expectError(
        apiRequest(
          harness.app,
          a,
          'post',
          '/library',
          agentBody(recordName('AG4 thief agent'), {
            model: DEFAULT_MODEL,
            skills: [foreignSkill.id],
          }),
        ),
        422,
      );
      expect([unseen.errorCode, unseen.reason]).toEqual([
        'RECORD_REJECTED',
        'skill_not_visible',
      ]);

      // A plugin agent that preloads the plugin's skill, given to `a`; then the skill leaves the plugin with the next release
      const plugin = await createPlugin(harness.app, leader, pluginName('ag4'));
      const pluginSkill = await copyIntoPlugin(
        harness.app,
        leader,
        (
          await createRecord(
            harness.app,
            leader,
            skillBody(recordName('AG4 plugin skill'), {
              text: 'AG4-PLUGIN-SECRET steps',
            }),
          )
        ).id,
        plugin.id,
      );
      const pluginAgentCopy = await copyIntoPlugin(
        harness.app,
        leader,
        (
          await createRecord(
            harness.app,
            leader,
            agentBody(recordName('AG4 plugin agent'), {
              model: DEFAULT_MODEL,
            }),
          )
        ).id,
        plugin.id,
      );
      if (pluginAgentCopy.kind !== 'agent') throw new Error('not an agent');
      const pluginAgent = await putRecord(
        harness.app,
        leader,
        pluginAgentCopy.id,
        {
          kind: 'agent',
          name: pluginAgentCopy.name,
          description: pluginAgentCopy.description,
          version: pluginAgentCopy.version,
          content: { ...pluginAgentCopy.content, skills: [pluginSkill.id] },
        },
      );
      if (pluginAgent.kind !== 'agent') throw new Error('not an agent');
      await releasePlugin(harness.app, leader, plugin.id);
      await setPluginAudience(harness.app, leader, plugin.id, {
        userIds: [a.id],
      });
      await setPluginEnabled(harness.app, a, plugin.id);
      const removed = await apiRequest(
        harness.app,
        leader,
        'delete',
        `/library/${pluginSkill.id}`,
      );
      expect(removed.status).toBe(204);
      await releasePlugin(harness.app, leader, plugin.id);
      // `a` is not the plugin's lead: he already reads the record under its listed name, `<plugin>:<name>`
      const pluginAgentName = (await getRecord(harness.app, a, pluginAgent.id))
        .name;

      const scriptTool = skillScriptToolName(ownSkill.id, 'sum');
      const refusedRead = (name: string) => [
        'refused',
        'record_unavailable',
        `There is no skill "${name}" in your catalogue.`,
      ];
      const rootTask = 'AG-INT-4: use the skills';
      const helperTask = 'AG-INT-4: the skilled helper assignment';
      const namedTask = 'AG-INT-4: an agent under the name of a skill';
      const pluginTask = 'AG-INT-4: the plugin agent assignment';
      const readBoth = [
        { tool: READ_SKILL_TOOL, args: { name: ownSkill.name } },
        { tool: READ_SKILL_TOOL, args: { name: foreignSkill.name } },
      ];
      const named = harness.model.script({ task: namedTask }, [], {
        thereafter: { text: 'Named done.' },
      });
      const root = harness.model.script(
        { task: rootTask },
        [
          {
            calls: [
              ...readBoth,
              {
                tool: 'start_agent',
                args: {
                  agent: ownSkill.name,
                  description: 'AG4 a skill as an agent',
                  prompt: namedTask,
                },
              },
              {
                tool: 'start_agent',
                args: {
                  agent: skilled.name,
                  description: 'AG4 skilled helper',
                  prompt: helperTask,
                },
              },
              {
                tool: 'start_agent',
                args: {
                  agent: pluginAgentName,
                  description: 'AG4 plugin agent',
                  prompt: pluginTask,
                },
              },
            ],
          },
          // The step after the read: the skill's script is a tool now
          { calls: [{ tool: scriptTool, args: {} }] },
        ],
        { thereafter: { text: 'Root done.' } },
      );
      const helper = harness.model.script(
        { task: helperTask },
        [{ calls: readBoth }],
        { thereafter: { text: 'Helper done.' } },
      );
      const pluginRun = harness.model.script({ task: pluginTask }, [], {
        thereafter: { text: 'Plugin agent done.' },
      });
      const { id: threadId } = await apiA.createThread();
      await apiA.send(threadId, rootTask);
      const view = await waitFor(
        () => apiA.history(threadId),
        (read) =>
          read.chat.status === 'idle' &&
          read.entries.filter((entry) => entry.kind === 'child_report')
            .length === 3 &&
          read.entries.at(-1)?.kind === 'model_answer',
        'the chat after the three reports',
      );

      // The chat: its own skill is read, the colleague's is not in its catalogue
      expect(resultsOf(view, READ_SKILL_TOOL)).toEqual([
        ['success', null, expect.stringContaining(ownText)],
        refusedRead(foreignSkill.name),
      ]);
      const catalogue = root.calls[0]?.toolDescriptions[READ_SKILL_TOOL] ?? '';
      expect(catalogue).toContain(ownSkill.name);
      expect(catalogue).not.toContain(foreignSkill.name);
      // The script of the read skill is a tool of the next step and runs
      expect(resultsOf(view, scriptTool)).toEqual([
        ['success', null, 'AG4 script ran'],
      ]);
      // DC-3: a skill's name starts what a missing name starts, a temporary agent: the skill's text is not its prompt
      expect(named.calls.length).toBeGreaterThanOrEqual(1);
      expect(
        named.calls.filter((call) => toldState(call).includes(ownText)),
      ).toEqual([]);

      // The own agent: the same answers from the same owner's list
      const helperPage = await apiA.agentPage(
        view.agents.find((agent) => agent.description === 'AG4 skilled helper')
          ?.agentId ?? '',
      );
      expect(resultsOf(helperPage, READ_SKILL_TOOL)).toEqual([
        ['success', null, expect.stringContaining(ownText)],
        refusedRead(foreignSkill.name),
      ]);

      // The plugin agent started by `<plugin>:<name>` runs its own prompt; its preload outside the list is skipped and logged on
      // every model step (the console sink writes each logger record as a JSON line), one step per model call
      expect(pluginRun.calls[0]?.instructions).toContain(
        pluginAgent.content.prompt,
      );
      expect(
        logged('preloaded skills read').filter(
          (fields) =>
            Array.isArray(fields.skipped) &&
            fields.skipped.some(
              (pin: { recordId?: unknown }) => pin.recordId === pluginSkill.id,
            ),
        ),
      ).toHaveLength(pluginRun.calls.length);

      // Neither secret text reached a model call
      const allCalls = JSON.stringify([
        ...root.calls,
        ...helper.calls,
        ...named.calls,
        ...pluginRun.calls,
      ]);
      expect(
        ['AG4-FOREIGN-SECRET', 'AG4-PLUGIN-SECRET'].filter((secret) =>
          allCalls.includes(secret),
        ),
      ).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  // INT-5 -------------------------------------------------------------------------------------------------------------
  // generative-ui design.md (Tests): the main chat shows a visual report through its own `present` call; malformed input never becomes UI.
  // Catches: (1) `present` not offered to the main chat or not run there; (2) the report's arguments not kept in the history the web
  //   renders from; (3) a report that fails the schema accepted instead of refused with the field path the model must correct.
  it(
    'INT-5 generative-ui: the chat present call keeps its report in the history; a malformed report is refused naming the field',
    async () => {
      const a = await user();
      const apiA = chatApi(harness.app, a);
      const report = {
        title: 'AG5 report',
        blocks: [
          { kind: 'section', title: 'Results' },
          { kind: 'metrics', items: [{ label: 'Tasks', value: '3' }] },
        ],
      };
      const malformed = {
        blocks: [
          { kind: 'table', columns: ['Task', 'State'], rows: [['Build']] },
        ],
      };
      const task = 'AG-INT-5: show the results';
      harness.model.script(
        { task },
        [
          {
            calls: [
              { tool: PRESENT_TOOL, args: report },
              { tool: PRESENT_TOOL, args: malformed },
            ],
          },
        ],
        { thereafter: { text: 'Shown.' } },
      );
      const { id: threadId } = await apiA.createThread();
      await apiA.send(threadId, task);
      const view = await untilAnswered(apiA, threadId, 'Shown.');

      expect(resultsOf(view, PRESENT_TOOL)).toEqual([
        ['success', null, 'Visual report added to the conversation.'],
        [
          'refused',
          'invalid_arguments',
          'blocks.0.rows.0: One cell per column is required',
        ],
      ]);
      // The arguments the web renders the report from come back as the model wrote them
      expect(
        view.entries.flatMap((entry) =>
          entry.kind === 'model_answer'
            ? entry.content.toolCalls.map((call) => [call.tool, call.args])
            : [],
        ),
      ).toEqual([
        [PRESENT_TOOL, report],
        [PRESENT_TOOL, malformed],
      ]);
      expect(
        view.entries.find(
          (entry) =>
            entry.kind === 'tool_result' &&
            entry.content.tool === PRESENT_TOOL &&
            entry.content.outcome === 'success',
        )?.content,
      ).toMatchObject({ args: report });
    },
    TEST_TIMEOUT_MS,
  );
});
