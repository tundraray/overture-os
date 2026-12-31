import { describe, expect, it } from 'vitest';

import {
  createScriptedModel,
  LOAD_TOOLS_TOOL,
} from '@overture-os/agents/testing';
import { newUser } from '@overture-os/db/testing';
import {
  argsHash,
  createFixtureFiles,
  fixtureCallsOf,
} from '@overture-os/mcp-fixture';

import {
  codeCallRowsOf,
  createAgentsHarness,
  historyLines,
  historyOf,
  testRecord,
  toolCallRowsOf,
  toolOutputOf,
  waitForTaskStatus,
} from './support/agentsHarness';
import { runCode, toolCallIdOf } from './support/logs-reader';
import { TRACKER_SERVER } from './support/mcp-servers';

/** Bound of one in-process test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

/** The heading of the shape block, copied from `src/mcp/tool-shape.ts`. */
const SHAPE_HEADER = 'Result structure (structuredContent):';

/** `search_tickets` as the model and a script name it. */
const SEARCH_TICKETS = `mcp__${TRACKER_SERVER}__search_tickets`;
const TICKETS_ARGS = { status: 'open', pageSize: 3 } as const;
/** What the fixture's `contract_violation` puts in place of the list (`applyResultFault`). */
const FAULT_TEXT = 'fixture fault: tickets is not a list';

describe('tool-output-shapes / core - the model sees the declared shapes, and a mismatching answer is not a failure', () => {
  it(
    '1 the loaded search_tickets carries its shape in the description, and a search_tickets answer that does not match its declared shape is returned as is and ends success, both from a direct call and from callTool in run_code',
    async () => {
      // Given: `search_tickets` registered with its shape, and the fixture set to answer every call with these
      // arguments with `tickets` as text (after its strict result check)
      const prompt = 'Count the open tickets';
      const ownerId = await newUser();
      const fixture = createFixtureFiles('tool-output-shapes');

      fixture.setFaults([
        {
          tool: 'search_tickets',
          argsHash: argsHash(TICKETS_ARGS),
          occurrences: 'all',
          mode: 'contract_violation',
        },
      ]);

      const model = createScriptedModel();

      const script = model.script({ task: prompt }, [
        {
          calls: [{ tool: LOAD_TOOLS_TOOL, args: { names: [SEARCH_TICKETS] } }],
        },
        { calls: [{ tool: SEARCH_TICKETS, args: TICKETS_ARGS }] },
        {
          calls: [
            runCode(
              'Open tickets',
              `return await callTool("${SEARCH_TICKETS}", ${JSON.stringify(TICKETS_ARGS)});`,
            ),
          ],
        },
        { text: 'Tickets read' },
      ]);

      const harness = await createAgentsHarness({
        model,
        fixture,
        mcpServers: ['tracker'],
        access: { [ownerId]: [TRACKER_SERVER] },
        root: testRecord('reader', { servers: [TRACKER_SERVER] }),
      });

      try {
        // When: the agent calls the tool directly, then from a read script, and ends its turn
        const { agentId } = await harness.sessions.start({
          ownerId,
          prompt,
          description: 'reader',
        });

        await script.called(4);
        await waitForTaskStatus(harness, agentId, ownerId, 'waiting');
        const directCallId = toolCallIdOf(script, 1);
        const runCallId = toolCallIdOf(script, 2);

        // Then: the loaded tool's description ends with the shape its server declared
        const description = script.calls[1]?.toolDescriptions[SEARCH_TICKETS];
        expect(description).toContain(`\n\n${SHAPE_HEADER}\n`);
        expect(description).toContain('closedAt: string | null');

        // Then: both calls reached the server and got the mismatching answer
        expect(
          fixtureCallsOf(fixture.callLog, {
            tool: 'search_tickets',
            args: TICKETS_ARGS,
          }).map((call) => call.mode),
        ).toEqual(['contract_violation', 'contract_violation']);

        // Then (A): the direct call ended success and the model saw the server's answer as is
        const history = await historyOf(harness, agentId, ownerId);

        expect(historyLines(history)).toEqual([
          `task: ${prompt}`,
          'model_answer:  [load_tools]',
          'tool_result: load_tools success',
          `model_answer:  [${TRACKER_SERVER}/search_tickets]`,
          'tool_result: search_tickets success',
          'model_answer:  [run_code]',
          'tool_result: run_code success',
          'model_answer: Tickets read []',
        ]);

        expect(
          toolOutputOf(script.calls[2]?.messages ?? [], directCallId),
        ).toContain(FAULT_TEXT);

        expect(
          (await toolCallRowsOf(harness.db, agentId)).map(
            (row) => `${row.tool} ${row.state} ${row.outcome}`,
          ),
        ).toEqual([
          'load_tools done success',
          'search_tickets done success',
          'run_code done success',
        ]);

        // Then (B): the script got the server's structuredContent as is (not a tool error, not a transport failure),
        // and the call from code is audited success
        const runEntry = history.find(
          (entry) =>
            entry.kind === 'tool_result' && entry.content.callId === runCallId,
        );

        const returned = JSON.parse(
          runEntry?.kind === 'tool_result' ? (runEntry.content.text ?? '') : '',
        ) as unknown;

        expect(returned).toMatchObject({ tickets: FAULT_TEXT });
        const codeRows = await codeCallRowsOf(harness.db, agentId, runCallId);

        expect(
          codeRows.map((row) => `${row.server}/${row.tool} ${row.outcome}`),
        ).toEqual([`${TRACKER_SERVER}/search_tickets success`]);
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
