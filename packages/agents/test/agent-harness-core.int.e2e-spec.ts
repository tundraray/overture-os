import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import {
  createLibraryDouble,
  createScriptedModel,
  inputLines,
} from '@overture-os/agents/testing';
import { conversations } from '@overture-os/db';
import { newUser, waitFor } from '@overture-os/db/testing';
import { createFixtureFiles, fixtureCallsOf } from '@overture-os/mcp-fixture';

import {
  childNoticesOf,
  createAgentsHarness,
  historyLines,
  historyOf,
  ledgerRowsOf,
  TEST_MODEL_DEFAULT,
  testRecord,
  toolCallRowsOf,
  toolOutputOf,
  waitForTaskStatus,
} from './support/agentsHarness';
import { BACKOFFICE_SERVER, LOGS_SERVER } from './support/mcp-servers';

/** Bound of one in-process test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

const CONTEXT_WINDOW = 50_000;
/** The compaction threshold of {@link CONTEXT_WINDOW}, ceil(0.9 * 50 000): far above the default usage of a scripted answer. */
const COMPACT_AT_TOKENS = 45_000;
const MAX_OUTPUT_TOKENS = 100;

const MCP_CALL_TIMEOUT_MS = 1000;

const GET_TRACE = `mcp__${LOGS_SERVER}__get_trace`;
const TRACE_A = { traceId: 'a'.repeat(32) };
const CREATE_INCIDENT_NOTE = `mcp__${BACKOFFICE_SERVER}__create_incident_note`;
const INCIDENT_NOTE = { orderId: 'ORD-1001', text: 'Customer charged twice' };

/** a secret-looking value sent as an object where `traceId` must be a string; no journal record may carry it. */
const SECRET_MARK = 'sk-int1-secret-7f3c9e';

/** The notice after a cut-off answer (`turn-rules.ts`). */
const CUT_OFF_NOTICE =
  'Your answer was cut off before its end and is not accepted as your report. ' +
  'Write the report again, shorter, so that it fits in one answer.';

describe('agent-harness / core - the loop tells the model what went wrong', () => {
  it(
    'calls with invalid MCP arguments are refused before the server, once each in the audit, the model reads the reason, and the journal holds names and numbers only',
    async () => {
      // Given: an agent on the `logs` server whose script makes two invalid calls, then a valid one
      const ownerId = await newUser();
      const fixture = createFixtureFiles();
      const model = createScriptedModel();

      const reader = model.script({ task: 'Read the trace' }, [
        {
          calls: [
            { tool: GET_TRACE, args: {} },
            { tool: GET_TRACE, args: { traceId: { token: SECRET_MARK } } },
          ],
        },
        { calls: [{ tool: GET_TRACE, args: TRACE_A }] },
        { text: 'the trace is read' },
      ]);

      const harness = await createAgentsHarness({
        model,
        fixture,
        access: { [ownerId]: [LOGS_SERVER] },
        root: testRecord('reader', { servers: [LOGS_SERVER] }),
      });

      try {
        // When: the agent works to its report
        const { agentId } = await harness.sessions.start({
          ownerId,
          prompt: 'Read the trace',
          description: 'reader',
        });

        await reader.called(3);
        await waitForTaskStatus(harness, agentId, ownerId, 'waiting');

        const [missingId, wrongTypeId] = reader.calls[0]?.toolCallIds ?? [];
        const [validId] = reader.calls[1]?.toolCallIds ?? [];
        if (validId === undefined) {
          throw new Error('the reader made fewer calls than scripted');
        }

        // Then (A, B): only the valid call reached the server; the history shows each refusal
        expect(
          fixtureCallsOf(fixture.callLog, { tool: 'get_trace' }),
        ).toHaveLength(1);

        expect(
          fixtureCallsOf(fixture.callLog, { tool: 'get_trace', args: TRACE_A }),
        ).toHaveLength(1);

        expect(
          historyLines(await historyOf(harness, agentId, ownerId)),
        ).toEqual([
          'task: Read the trace',
          `model_answer:  [${LOGS_SERVER}/get_trace, ${LOGS_SERVER}/get_trace]`,
          'tool_result: get_trace refused invalid_arguments',
          'tool_result: get_trace refused invalid_arguments',
          `model_answer:  [${LOGS_SERVER}/get_trace]`,
          'tool_result: get_trace success',
          'model_answer: the trace is read []',
        ]);

        // Then (A, B): one `tool_call_refused` audit record per refusal, none for the call that ran
        const refusedEntry = {
          kind: 'tool_call_refused',
          actor: ownerId,
          objectType: 'tool',
          objectId: `${LOGS_SERVER}/get_trace`,
          outcome: 'rejected',
          reason: 'invalid_arguments',
        };

        expect(harness.auditEntries).toEqual([refusedEntry, refusedEntry]);

        // Then (A): the model reads which argument is wrong and what was expected
        const afterInvalid = reader.calls[1]?.messages ?? [];

        expect(toolOutputOf(afterInvalid, missingId)).toContain(
          "[refused: invalid_arguments]\narguments must have required property 'traceId'",
        );

        expect(toolOutputOf(afterInvalid, wrongTypeId)).toContain(
          '[refused: invalid_arguments]\narguments/traceId must be string',
        );

        // Then (C): the first model step's journal names what the model saw and chose
        const firstStep = harness.logs.find(
          (record) =>
            record.message === 'agent step finished' &&
            record.fields.agentId === agentId &&
            record.fields.stepKind === 'model',
        );

        const shown = reader.calls[0]?.toolNames ?? [];

        expect(firstStep?.fields).toMatchObject({
          toolsShown: shown.length,
          toolNamesShown: shown,
          toolsChosen: [GET_TRACE, GET_TRACE],
          directCalls: 2,
          runCodeCalls: 0,
          cutOff: false,
        });

        // Then (C): the result size of the valid call is the length of the text the model read
        const finished = harness.logs.find(
          (record) =>
            record.message === 'tool call finished' &&
            record.fields.callId === validId,
        );

        const validCall = (await toolCallRowsOf(harness.db, agentId)).find(
          (call) => call.callId === validId,
        );

        expect(finished?.fields.resultChars).toBe(
          validCall?.resultText?.length,
        );

        // Then (C): no record of this part carries the secret-looking argument value
        const journal = harness.logs.filter((record) =>
          [
            'agent step finished',
            'tool call finished',
            'tool arguments not checked',
            'compaction failed: the summary was not taken',
          ].includes(record.message),
        );

        expect(journal.length).toBeGreaterThan(0);

        expect(
          journal.filter((record) =>
            JSON.stringify(record).includes(SECRET_MARK),
          ),
        ).toEqual([]);
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a confirmed create_incident_note that times out ends unknown, and the model reads its text',
    async () => {
      // Given: a writer whose one answer writes a note, on a server that never answers a call
      const ownerId = await newUser();
      const fixture = createFixtureFiles();

      fixture.setFaults([
        {
          tool: 'create_incident_note',
          argsHash: '*',
          occurrences: 'all',
          mode: 'hang',
        },
      ]);

      const model = createScriptedModel();

      const writer = model.script(
        { task: 'Write the note to a silent server' },
        [
          { calls: [{ tool: CREATE_INCIDENT_NOTE, args: INCIDENT_NOTE }] },
          { text: 'report after the timeout' },
        ],
      );

      const harness = await createAgentsHarness({
        model,
        fixture,
        access: { [ownerId]: [BACKOFFICE_SERVER] },
        variables: { MCP_CALL_TIMEOUT_MS: String(MCP_CALL_TIMEOUT_MS) },
        root: testRecord('writer', { servers: [BACKOFFICE_SERVER] }),
      });

      try {
        // When: the user approves the note, and the note times out
        const { agentId } = await harness.sessions.start({
          ownerId,
          prompt: 'Write the note to a silent server',
          description: 'writer',
        });

        await waitFor(
          () => harness.sessions.get(agentId, ownerId),
          (view) => view.status === 'awaiting_confirmation',
          'the confirmation request of the writer',
        );

        const request = (
          await harness.sessions.confirmations(agentId, ownerId)
        ).find((c) => c.status === 'open');

        if (request === undefined) {
          throw new Error('the writer has no confirmation request');
        }

        expect(
          await harness.sessions.resolveConfirmation({
            decisionId: request.decisionId,
            ownerId,
            approve: true,
          }),
        ).toEqual({ outcome: 'resolved' });

        await writer.called(2);
        await waitForTaskStatus(harness, agentId, ownerId, 'waiting');

        // Then: the request reached its server once and got no answer
        expect(
          fixtureCallsOf(fixture.callLog, {
            tool: 'create_incident_note',
            args: INCIDENT_NOTE,
          }).map((entry) => entry.mode),
        ).toEqual(['hang']);

        // Then (A): the changing call is `unknown` in the call record and the history
        expect(
          (await toolCallRowsOf(harness.db, agentId)).map(
            (call) => `${call.tool} ${call.state} ${call.outcome ?? '-'}`,
          ),
        ).toEqual(['create_incident_note done unknown']);

        expect(
          historyLines(await historyOf(harness, agentId, ownerId)),
        ).toEqual([
          'task: Write the note to a silent server',
          `model_answer:  [${BACKOFFICE_SERVER}/create_incident_note]`,
          'tool_result: create_incident_note unknown',
          'model_answer: report after the timeout []',
        ]);

        // Then (A): the model's next input holds the platform's text of the outcome
        const [noteCallId] = writer.calls[0]?.toolCallIds ?? [];

        expect(
          toolOutputOf(writer.calls[1]?.messages ?? [], noteCallId),
        ).toContain(
          `[unknown]\nThe call to ${BACKOFFICE_SERVER} got no answer: the server did not answer in time (timeout). ` +
            'The action may have been carried out. Do not repeat it before checking whether it was.',
        );
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a child agent whose answer is cut off at the length limit gets a notice and finishes only with its next, complete answer, which is the report its parent receives',
    async () => {
      // Given: a root that starts the child agent `scout`, whose first answer is cut off at the length limit
      const ownerId = await newUser();
      const library = createLibraryDouble();
      library.add(testRecord('scout'));
      const model = createScriptedModel();

      const root = model.script(
        { task: 'Coordinate the scout' },
        [
          {
            calls: [
              {
                tool: 'start_agent',
                args: {
                  agent: 'scout',
                  description: 'scout',
                  prompt: 'Scout task',
                },
              },
            ],
          },
        ],
        { thereafter: { text: 'noted' } },
      );

      const scout = model.script({ task: 'Scout task' }, [
        { text: 'The report starts and brea', cutOff: true },
        { text: 'The full report' },
      ]);

      const harness = await createAgentsHarness({
        model,
        access: {},
        library,
        root: testRecord('coordinator', { tools: ['start_agent'] }),
      });

      try {
        // When: the root starts the scout, the scout answers twice, the root reads the report
        const { agentId: rootId } = await harness.sessions.start({
          ownerId,
          prompt: 'Coordinate the scout',
          description: 'coordinator',
        });

        const rootCalls = await waitFor(
          () => toolCallRowsOf(harness.db, rootId),
          (calls) => calls.some((call) => call.childTaskId !== null),
          'the scout started by the root',
        );

        const agentId = rootCalls.find(
          (call) => call.childTaskId !== null,
        )?.childTaskId;

        if (agentId === undefined || agentId === null) {
          throw new Error('the root started no scout');
        }

        await waitForTaskStatus(harness, agentId, ownerId, 'completed');
        await root.called(3);
        await waitForTaskStatus(harness, rootId, ownerId, 'waiting');

        // Then (A): the cut answer is followed by the notice, and only the full answer finished the scout
        expect(
          historyLines(await historyOf(harness, agentId, ownerId)),
        ).toEqual([
          'task: Scout task',
          'model_answer: The report starts and brea []',
          `notice: ${CUT_OFF_NOTICE}`,
          'model_answer: The full report []',
        ]);

        const rootReports = (await historyOf(harness, rootId, ownerId)).flatMap(
          (entry) =>
            entry.kind === 'child_report' ? [entry.content.text] : [],
        );

        expect(rootReports).toEqual(['The full report']);

        // Then (B): the second input holds the notice after the cut answer; the root was told once, with the
        // full text; both scout calls are ledger rows
        expect(inputLines(scout.calls[1]?.messages ?? [])).toEqual([
          'user: Scout task',
          'assistant: The report starts and brea []',
          `user: [notice] ${CUT_OFF_NOTICE}`,
        ]);

        const notices = await childNoticesOf(harness.db, rootId, agentId);

        expect(
          notices.map(({ payload }) => [
            payload.status,
            payload.result?.report,
          ]),
        ).toEqual([['completed', 'The full report']]);

        expect(await ledgerRowsOf(harness.db, ownerId, agentId)).toHaveLength(
          2,
        );

        // Then (C): the journal of the scout's two model steps
        const steps = harness.logs
          .filter(
            (record) =>
              record.message === 'agent step finished' &&
              record.fields.agentId === agentId,
          )
          .map(({ fields }) => [
            fields.cutOff,
            fields.toolsChosen,
            fields.directCalls,
            fields.runCodeCalls,
          ]);

        expect(steps).toEqual([
          [true, [], 0, 0],
          [false, [], 0, 0],
        ]);
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a compaction that returns an empty summary keeps the task running with its whole history, writes a compaction_failed event and no compaction entry, and the next step is a model call, not a second compaction',
    async () => {
      // Given: a root whose first answer reports input tokens at the threshold of its model's window and whose compaction
      // call returns an empty summary
      const ownerId = await newUser();
      const model = createScriptedModel();

      const compactor = model.script({ agent: 'empty-compactor' }, [
        { text: 'first answer', usage: { inputTokens: COMPACT_AT_TOKENS } },
        { text: '' },
        { text: 'answer after the empty summary' },
      ]);

      const harness = await createAgentsHarness({
        model,
        access: {},
        contextLimits: {
          [TEST_MODEL_DEFAULT]: {
            contextWindowTokens: CONTEXT_WINDOW,
            maxOutputTokens: MAX_OUTPUT_TOKENS,
          },
        },
        root: testRecord('empty-compactor'),
      });

      try {
        // When: the root answers at the threshold, then gets a message
        const { agentId } = await harness.sessions.start({
          ownerId,
          prompt: 'Compact me',
          description: 'compactor',
        });

        await compactor.called(1);
        await waitForTaskStatus(harness, agentId, ownerId, 'waiting');

        await harness.sessions.send({
          agentId,
          ownerId,
          text: 'next question',
        });

        await compactor.called(3);
        await waitForTaskStatus(harness, agentId, ownerId, 'waiting');

        // Then (A): the task did not fail; the history keeps the delivered message, the failure event and no compaction
        expect(
          historyLines(await historyOf(harness, agentId, ownerId)),
        ).toEqual([
          'task: Compact me',
          'model_answer: first answer []',
          'event: compaction_failed empty_summary',
          'user_message: next question',
          'model_answer: answer after the empty summary []',
        ]);

        // Then (B): the second call was the compaction, the third a model call over the whole history
        expect(compactor.calls).toHaveLength(3);

        expect(inputLines(compactor.calls[1]?.messages ?? [])).toEqual([
          'user: Compact me',
          'assistant: first answer []',
        ]);

        expect(compactor.calls.map((call) => call.temporaryMessage)).toEqual([
          null,
          expect.stringMatching(
            /^The conversation above is getting too long\./,
          ),
          null,
        ]);

        expect(inputLines(compactor.calls[2]?.messages ?? [])).toEqual([
          'user: Compact me',
          'assistant: first answer []',
          'user: [event] compaction_failed: empty_summary',
          'user: next question',
        ]);

        // Then (C): one warn with the agent, the step, the model, the reason and the failure's number; the
        // compaction call is a ledger row but not a turn (the message reset the root's counter, the last model call made it 1)
        const warns = harness.logs.filter(
          (record) =>
            record.message === 'compaction failed: the summary was not taken',
        );

        expect(
          warns.map(({ level, fields }) => [
            level,
            fields.agentId,
            fields.model,
            fields.reason,
            fields.failureInARow,
          ]),
        ).toEqual([['warn', agentId, TEST_MODEL_DEFAULT, 'empty_summary', 1]]);

        expect(typeof warns[0]?.fields.stepNo).toBe('number');

        expect(await ledgerRowsOf(harness.db, ownerId, agentId)).toHaveLength(
          3,
        );

        const [session] = await harness.db
          .select({ turns: conversations.turns })
          .from(conversations)
          .where(eq(conversations.id, agentId));

        expect(session?.turns).toBe(1);
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
