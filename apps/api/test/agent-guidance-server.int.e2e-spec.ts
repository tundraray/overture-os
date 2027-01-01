import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  CATALOGUE_HEADINGS,
  listUnder,
  skillScriptToolName,
  toldState,
} from '@overture-os/agents/testing';
import {
  AGENTS_QUESTION_CONFIRMATION,
  AnswersInvalidErrorSchema,
  ASK_USER_TOOL,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  INSTRUCTIONS_MAX_LENGTH,
  OrganisationInstructionsSchema,
  READ_SKILL_TOOL,
  SET_PERSONAL_INSTRUCTIONS_TOOL,
  type AgentPageView,
  type Confirmation,
  type ConversationView,
  type CreateRecordBody,
  type SkillContent,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';

import {
  allowRole,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
} from './support/access';
import {
  chatApi,
  expectBody,
  expectError,
  untilAnswered,
  type ChatApi,
} from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  agentBody,
  createRecord,
  pointBuiltinsAt,
  recordName,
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

/** The lines the step puts before the two instruction texts. */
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

describe('instructions, questions and skills: server integration (real AppModule + real Postgres, scripted model)', () => {
  let harness: TestApp;
  let admin: Session;
  let roleId: string | undefined;
  /** Every user the file made: deleted in `afterAll`, their conversations and records by cascade. */
  const users: string[] = [];
  let restoreBuiltins: (() => Promise<void>) | undefined;
  let restoreModels: (() => Promise<void>) | undefined;
  let user: () => Promise<Session>;

  beforeAll(async () => {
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

  it(
    'a personal instruction is saved only by the owner approval, as edited, into the caller row only, with one result record per call that carries no text',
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
          line.includes('personal instructions saved'),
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

  it(
    'a question waits as a card of its owner, wrong answers leave it open with violations by id, the answers reach the model',
    async () => {
      const a = await user();
      const apiA = chatApi(harness.app, a);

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

      const asking = harness.model.script(
        { task: askTask },
        [{ calls: [{ tool: ASK_USER_TOOL, args: { steps } }] }],
        { thereafter: { text: 'Report built.' } },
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

      // The owner's wrong answers are 400; the card stays open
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
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'only an administrator writes the organisation instruction; it and the task owner personal text reach every model call, another user text never',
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
        ]) {
          expect((await expectError(refused, 403)).errorCode).toBe(
            'ADMIN_REQUIRED',
          );
        }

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

  // Catches: `read_skill` or the catalogue reading past the task owner's list (a colleague's private skill, in the chat
  //   or an agent); the script tool of a read skill not wired to the run; a skill's text run as an agent's prompt.
  it(
    'skills: read_skill and the catalogue follow the owner list in the chat and an agent; a foreign skill is not read',
    async () => {
      const a = await user();
      const b = await user();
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

      const scriptTool = skillScriptToolName(ownSkill.id, 'sum');

      const refusedRead = (name: string) => [
        'refused',
        'record_unavailable',
        `There is no skill "${name}" in your catalogue.`,
      ];

      const rootTask = 'AG-INT-4: use the skills';
      const helperTask = 'AG-INT-4: the skilled helper assignment';
      const namedTask = 'AG-INT-4: an agent under the name of a skill';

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

      const { id: threadId } = await apiA.createThread();
      await apiA.send(threadId, rootTask);

      const view = await waitFor(
        () => apiA.history(threadId),
        (read) =>
          read.chat.status === 'idle' &&
          read.entries.filter((entry) => entry.kind === 'child_report')
            .length === 2 &&
          read.entries.at(-1)?.kind === 'model_answer',
        'the chat after the two reports',
      );

      // The chat: its own skill is read, the colleague's is not in its catalogue
      expect(resultsOf(view, READ_SKILL_TOOL)).toEqual([
        ['success', null, expect.stringContaining(ownText)],
        refusedRead(foreignSkill.name),
      ]);

      const [firstCall] = root.calls;
      if (firstCall === undefined) throw new Error('the chat made no call');

      const catalogue = listUnder(firstCall, CATALOGUE_HEADINGS.skills).join(
        '\n',
      );

      expect(catalogue).toContain(ownSkill.name);
      expect(catalogue).not.toContain(foreignSkill.name);

      // The script of the read skill is a tool of the next step and runs
      expect(resultsOf(view, scriptTool)).toEqual([
        ['success', null, 'AG4 script ran'],
      ]);

      // a skill's name starts what a missing name starts, a temporary agent: the skill's text is not its prompt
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

      // The secret text reached no model call
      const allCalls = JSON.stringify([
        ...root.calls,
        ...helper.calls,
        ...named.calls,
      ]);

      expect(allCalls).not.toContain('AG4-FOREIGN-SECRET');
    },
    TEST_TIMEOUT_MS,
  );
});
