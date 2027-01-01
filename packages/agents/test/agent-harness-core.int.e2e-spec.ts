import { describe, expect, it } from 'vitest';

import { createScriptedModel } from '@overture-os/agents/testing';
import { newUser, waitFor } from '@overture-os/db/testing';
import { createFixtureFiles, fixtureCallsOf } from '@overture-os/mcp-fixture';

import {
  createAgentsHarness,
  historyLines,
  historyOf,
  testRecord,
  toolCallRowsOf,
  toolOutputOf,
  waitForTaskStatus,
} from './support/agentsHarness';
import { BACKOFFICE_SERVER, LOGS_SERVER } from './support/mcp-servers';

/** Bound of one in-process test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

const MCP_CALL_TIMEOUT_MS = 1000;

const GET_TRACE = `mcp__${LOGS_SERVER}__get_trace`;
const TRACE_A = { traceId: 'a'.repeat(32) };
const CREATE_INCIDENT_NOTE = `mcp__${BACKOFFICE_SERVER}__create_incident_note`;
const INCIDENT_NOTE = { orderId: 'ORD-1001', text: 'Customer charged twice' };

/** a secret-looking value sent as an object where `traceId` must be a string; no journal record may carry it. */
const SECRET_MARK = 'sk-int1-secret-7f3c9e';

describe('agent-harness / core - the loop tells the model what went wrong', () => {
  it(
    'calls with invalid MCP arguments are refused before the server, once each in the audit, the model reads the reason, and the journal does not carry the argument values',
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

        // Then (C): no journal record carries the secret-looking argument value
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
});
