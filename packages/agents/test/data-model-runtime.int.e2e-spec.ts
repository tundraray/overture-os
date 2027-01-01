import { describe, expect, it } from 'vitest';

import { createScriptedModel } from '@overture-os/agents/testing';
import type { CodeRunner } from '@overture-os/code-runner';
import { newUser } from '@overture-os/db/testing';

import {
  createAgentsHarness,
  historyOf,
  testRecord,
  toolOutputOf,
  waitForTaskStatus,
} from './support/agentsHarness';
import { runCode, toolCallIdOf } from './support/logs-reader';
import { LOGS_SERVER } from './support/mcp-servers';

/** Bound of one in-process test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

/** What the substituted executor throws: an exception the tool does not expect. */
const THROWN = 'executor exploded: socket closed';

describe('data-model / runtime - a failure reaches the model as text, and a throwing tool is a call error', () => {
  // ---------------------------------------------------------------------------------------------------------------
  // the exception of a tool
  // ---------------------------------------------------------------------------------------------------------------
  // "The `child_report` of a failed child and the error text of the `task` tool hold the failure text ...; a tool that
  // threw
  //   an exception closes the call with the outcome `tool_error` and the error text, and the agent takes the next step."
  // Catches: (1) a tool's exception fails the agent instead of closing its call; (2) the call error lacks the
  // exception's text, or the
  //   exception is not logged with the call's id.
  it(
    'a run_code whose executor throws is closed tool_error with the text, logged with the call id, and the model is called next',
    async () => {
      // Given: an agent that may read `logs` and runs code on an executor that throws
      const ownerId = await newUser();
      const model = createScriptedModel();

      const throwing: CodeRunner = {
        run: () => Promise.reject(new Error(THROWN)),
      };

      const harness = await createAgentsHarness({
        model,
        access: { [ownerId]: [LOGS_SERVER] },
        root: testRecord('reader', { servers: [LOGS_SERVER] }),
        codeRunner: throwing,
      });

      const prompt = 'Count the errors in the logs';

      const script = model.script({ task: prompt }, [
        { calls: [runCode('Error count', 'return 1;')] },
        { text: 'The executor failed; I will try another way.' },
      ]);

      try {
        // When: the agent runs the code
        const { agentId } = await harness.sessions.start({
          ownerId,
          prompt,
          description: 'reader',
        });

        await script.called(2);
        await waitForTaskStatus(harness, agentId, ownerId, 'waiting');

        // Then: the call is closed tool_error with the exception's text, and the next step was the model's, which saw it
        const results = (await historyOf(harness, agentId, ownerId)).flatMap(
          (entry) =>
            entry.kind === 'tool_result' && entry.content.tool === 'run_code'
              ? [{ outcome: entry.content.outcome, text: entry.content.text }]
              : [],
        );

        expect(results).toEqual([
          { outcome: 'tool_error', text: expect.stringContaining(THROWN) },
        ]);

        const callId = toolCallIdOf(script, 0);

        expect(toolOutputOf(script.calls[1]?.messages ?? [], callId)).toContain(
          THROWN,
        );

        // Then: the exception is logged as an error with the call's id
        expect(
          harness.logs.filter(
            (record) =>
              record.level === 'error' &&
              record.message === 'tool threw; the call ends as a tool error' &&
              record.fields.callId === callId,
          ),
        ).toHaveLength(1);
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
