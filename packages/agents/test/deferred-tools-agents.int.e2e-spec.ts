// deferred-tools / agents - agents-package integration test (in-process `RuntimeModule` + `createAgents` over real Postgres, MCP fixture process, scripted model)
// Design Doc: docs/features/deferred-tools/design-agents.md, Test Strategy, third item (the main path); PRD: docs/features/deferred-tools/prd.md
//   AC-01.1, AC-02.1, AC-02.2 (the wiring half), AC-03.1.
// Budget: 1 integration test for the part; 0 E2E. The list of a request (order, first description, a start after a load, a name without a right) and
//   `load_tools` execution are unit tables next to the code (packages/agents/src/agent/rules/request-tools.spec.ts, tools/load-tools.spec.ts); this test proves only what
//   they cannot see: the real registry rights, the real step loop reading its own history, the provider request and the call reaching the server.
//
// Harness (follows agent-platform-agents.int.e2e-spec.ts and support/agentsHarness.ts): real Postgres, real `RuntimeModule` and `createAgents`,
//   the fixture process with `logs` and `backoffice` registered; only the model is a double (`createScriptedModel`, which records the tools
//   of each request with their descriptions and schemas).

import { describe, expect, it } from 'vitest';

import {
  catalogueOf,
  createScriptedModel,
  LOAD_TOOLS_TOOL,
} from '@overture-os/agents/testing';
import { newUser } from '@overture-os/db/testing';
import { createFixtureFiles, fixtureCallsOf } from '@overture-os/mcp-fixture';

import {
  createAgentsHarness,
  historyLines,
  historyOf,
  testRecord,
  toolOutputOf,
  waitForTaskStatus,
} from './support/agentsHarness';
import { BACKOFFICE_SERVER, LOGS_SERVER } from './support/mcp-servers';

/** Bound of one in-process test; the story settles far sooner. */
const TEST_TIMEOUT_MS = 120_000;

/** The `logs` tools as the model names them, in the registry's order (by tool name). */
const LOGS_TOOLS = [
  `mcp__${LOGS_SERVER}__aggregate_logs`,
  `mcp__${LOGS_SERVER}__get_trace`,
  `mcp__${LOGS_SERVER}__search_logs`,
];
const GET_TRACE = `mcp__${LOGS_SERVER}__get_trace`;
/** A `backoffice` tool: the definition names every server, the user has no right to this one. */
const GET_ORDER = `mcp__${BACKOFFICE_SERVER}__get_order`;
const TRACE = { traceId: 'a'.repeat(32) };

describe('deferred-tools / agents - MCP tools are shown as a catalogue and loaded on demand', () => {
  // AC: AC-01.1 "no MCP schema in the request, `load_tools` lists every allowed MCP tool"; AC-02.1 "the result of `load_tools` carries the
  //   tool's schema"; AC-02.2 "a name without a right reads as a tool that is not there"; AC-03.1 "from the next step the loaded tool is in the
  //   request with its schema and the model calls it as today".
  // Catches: the registry's rights filter not applied to the catalogue (a tool without a right listed or loadable), the step not reading its own
  //   `load_tools` result from the history (the tool never shown), the loaded tool shown without its schema, and the call of the loaded tool not
  //   reaching the server.
  it(
    'step 1 offers load_tools, lists the allowed MCP tools and sends no MCP schema; after load_tools the next request offers the loaded tool with its schema, and its call reaches the server',
    async () => {
      // Given: a user allowed `logs` only, whose agent's definition names every server
      const ownerId = await newUser();
      const prompt = 'Read the payment trace';
      const fixture = createFixtureFiles('deferred-tools');
      const model = createScriptedModel();
      const script = model.script({ task: prompt }, [
        {
          calls: [
            {
              tool: LOAD_TOOLS_TOOL,
              args: { names: [GET_TRACE, GET_ORDER] },
            },
          ],
        },
        { calls: [{ tool: GET_TRACE, args: TRACE }] },
        { text: 'The trace is read' },
      ]);
      const harness = await createAgentsHarness({
        model,
        fixture,
        access: { [ownerId]: [LOGS_SERVER] },
        root: testRecord('reader', { servers: ['*'] }),
      });
      try {
        // When: the agent loads two tools, then calls the loaded one
        const { agentId } = await harness.sessions.start({
          ownerId,
          prompt,
          description: 'reader',
        });
        await script.called(3);
        await waitForTaskStatus(harness, agentId, ownerId, 'waiting');
        const [first, second] = script.calls;

        // Then (AC-01.1): the first request has `load_tools` and no MCP tool; the lists of tools to load name those of `logs` only
        expect(first?.toolNames).toContain(LOAD_TOOLS_TOOL);
        expect(
          first?.toolNames.filter((name) => name.startsWith('mcp__')),
        ).toEqual([]);
        expect(first && catalogueOf(first)).toEqual(LOGS_TOOLS);

        // Then (AC-02.1, AC-02.2): the result reads the loaded tool's schema, and the name without a right as a tool that is not there
        const loadResult = toolOutputOf(
          second?.messages ?? [],
          first?.toolCallIds[0],
        );
        expect(loadResult).toContain(`Tool ${GET_TRACE}\n`);
        expect(loadResult).toContain('Arguments (JSON Schema): {');
        // The result reaches the model inside a data block, where quotes are escaped.
        expect(loadResult).toContain(
          `There is no tool &quot;${GET_ORDER}&quot; among the tools available to you.`,
        );

        // Then (AC-03.1): the next request offers the loaded tool with its schema, the catalogue unchanged, and nothing of `backoffice`
        expect(
          second?.toolNames.filter((name) => name.startsWith('mcp__')),
        ).toEqual([GET_TRACE]);
        expect(second?.toolSchemas[GET_TRACE]).toMatchObject({
          properties: { traceId: { type: 'string' } },
          required: expect.arrayContaining(['traceId']),
        });
        expect(second && catalogueOf(second)).toEqual(LOGS_TOOLS);

        // Then: the call of the loaded tool reached the server once, and the history holds the load and the call
        expect(
          fixtureCallsOf(fixture.callLog, { tool: 'get_trace', args: TRACE }),
        ).toHaveLength(1);
        expect(
          historyLines(await historyOf(harness, agentId, ownerId)),
        ).toEqual([
          `task: ${prompt}`,
          `model_answer:  [${LOAD_TOOLS_TOOL}]`,
          `tool_result: ${LOAD_TOOLS_TOOL} success`,
          `model_answer:  [${LOGS_SERVER}/get_trace]`,
          'tool_result: get_trace success',
          'model_answer: The trace is read []',
        ]);
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
