// tool-output-shapes / core - agents-package integration tests (in-process `RuntimeModule` + `createAgents` over real Postgres, real MCP fixture process, scripted model)
// Design Doc: docs/features/tool-output-shapes/design-core.md (v1.0), Test Strategy UC-3, UC-4 (KD-1, KD-2, KD-5, KD-6, DC-1, DC-4)
// PRD: docs/features/tool-output-shapes/prd.md (AC-01.1, AC-03.1, AC-03.2 after the refresh, AC-04.1, AC-05.1)
// Generated: 2026-11-21 | Part: core (single part) | Test type: Integration (no E2E file: see "Budget")
// Implementation timing: written alongside the slice each test names - INT-2 with the stored `outputSchema`, the shape text in
//   `mcpSessionToolOf` and the fixture shapes (it is the guard of KD-5, so it stays green as long as nobody hands the shape to the SDK client).
//
// File name follows the repo convention of the `agents` package (`<feature>-<part>.int.e2e-spec.ts` under packages/agents/test, picked up by `vitest.config.e2e.ts`,
// run with `pnpm --filter @overture-os/agents test:e2e`, never in the default `vitest run`). The comments above each test are its rows' specification.
// Tests are written with their tasks and run once, at the end of the part (project rule "Tests only at the end").
//
// Harness (follows custom-agents-runtime.int.e2e-spec.ts and code-execution.int.e2e-spec.ts, support/agentsHarness.ts):
//   real Postgres, real `RuntimeModule` and `createAgents`; the scripted `ModelClient` of `@overture-os/agents/testing` is the only model double and records every call;
//   the MCP fixture process is the real one, its three sources registered through the registry under the run's names (`LOGS_SERVER`, `BACKOFFICE_SERVER`, `TRACKER_SERVER`
//   of support/mcp-servers.ts) - `createAgentsHarness({ mcpServers: ['logs', 'backoffice', 'tracker'], ... })`, because the harness registers `logs` and `backoffice` only by
//   default and `search_tickets` lives on `tracker`. Registration goes through `registerFixtureServers`, which re-reads `tools/list` (the registry's `listChecked`),
//   so the stored list of the test's servers carries the fixture's shapes: that is "the administrator refreshed the tools" (AC-03.2, second half).
//   Isolation: a unique owner `newUser()` per test with access to the three servers (`access: { [ownerId]: [...] }`), a root record `testRecord('reader', { servers: [...] })`,
//   its own `createFixtureFiles(...)`; no sleeps, the scripted model's `called(n)` and `waitForTaskStatus` order the steps.
//
// INT-2 reads the description the provider got from `RecordedModelCall.toolDescriptions` of `packages/agents/src/testing.ts` (Design Doc UC-3: "the description is read
//   from the recorded model call").
//
// Budget: Integration 1 of 3 (INT-2). E2E 0 of 1-2: the only user-visible journey of this part is the owner's rerun of tasks 2 and 3 on Haiku (PRD, Success
//   Criteria), which is a paid manual check, not a CI test; UC-3 and UC-4 already cover the platform side of that journey end to end (description reaches the model,
//   a script reading it is not broken by a mismatching answer).
//
// Proven elsewhere (not in this file; the plan reads this to avoid a second test for an AC already proven):
// - unit, packages/agents/src, ONE table-driven test of the pure shape-text function and the description builder (UC-1, UC-2; per pure-decision.md, not skeletoned here):
//   nested object with array and `string | null`, optional field, `enum`, array root, recursive `$ref`, unknown keyword, shape over the limit, tool without shape,
//   an old stored list item without `outputSchema` - AC-02.1, AC-02.2, AC-03.1 (rule), AC-03.2 (before the refresh), DC-1, DC-2 (repeat build gives the same text), DC-3
// - unit (existing), packages/agents/src/agent/tool-declaration.spec.ts: agents started by other agents and deep agent subagents build their set through the same `toolsFor`
//   - AC-01.2; and the model step and the compaction step get their definitions from that one call - DC-2 (second half)
// - existing, apps/api MCP servers panel test: the tool view is compared as a whole and has no shape - DC-4
// - by construction (KD-6): each fixture tool's result passes its strict zod result schema before it is sent, so a shape that diverges from a real answer fails at the
//   first call of that tool in any integration test; no separate test of "shape equals answer" (AC-05.1, second half)
// - not automated: the owner's rerun of tasks 2 and 3 on Haiku (PRD, Success Criteria).
//
// acProof: see the JSON of the generation report; the table below is the same mapping.
// AC -> proving test:
// - AC-01.1, AC-03.2 (after the refresh), AC-04.1: INT-2
// - AC-01.2, AC-02.1, AC-02.2, AC-03.1, AC-03.2 (before the refresh): unit, as listed above

import {
  argsHash,
  createFixtureFiles,
  fixtureCallsOf,
} from '@overture-os/mcp-fixture';
import {
  createScriptedModel,
  LOAD_TOOLS_TOOL,
} from '@overture-os/agents/testing';
import { describe, expect, it } from 'vitest';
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
import { newUser } from '@overture-os/db/testing';

/** Bound of one in-process test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

/** The heading of the shape block, copied from `src/mcp/tool-shape.ts`. */
const SHAPE_HEADER = 'Result structure (structuredContent):';

/** `search_tickets` as the model and a script name it. */
const SEARCH_TICKETS = `mcp__${TRACKER_SERVER}__search_tickets`;
/** The arguments of both calls of INT-2: a short page of open tickets. */
const TICKETS_ARGS = { status: 'open', pageSize: 3 } as const;
/** What the fixture's `contract_violation` puts in place of the list (`applyResultFault`). */
const FAULT_TEXT = 'fixture fault: tickets is not a list';

describe('tool-output-shapes / core - the model sees the declared shapes, and a mismatching answer is not a failure', () => {
  // ---------------------------------------------------------------------------------------------------------------
  // INT-2: an answer that does not match the declared shape is returned as is, directly and through callTool
  // ---------------------------------------------------------------------------------------------------------------
  // AC: AC-04.1 "Given a tool with a shape returned an answer that does not match it (a missing field, an extra field, another type or text only), when the tool is called directly or through
  //   `callTool`, then the agent gets this answer the same way as from a tool without a shape, and the audit row carries the same outcome class."
  //   Design: UC-4, KD-5 (the platform never hands the declared shape to the SDK client; the SDK would turn a mismatch into a `ProtocolError`, i.e. a transport failure).
  // Behavior: `search_tickets` is registered with its shape; the fixture is set to `contract_violation` for it (`fixture.setFaults([{ tool: 'search_tickets', argsHash: <hash of the
  //   call's args, see `argsHash` in packages/mcp-fixture/src/test-support.ts>, occurrences: 'all', mode: 'contract_violation' }])` - the fixture changes the answer AFTER the
  //   strict result check, so `tickets` arrives as the text `fixture fault: tickets is not a list`) -> the scripted agent calls the tool directly, then calls `run_code` whose
  //   script does `callTool("mcp__${TRACKER_SERVER}__search_tickets", <same args>)` and returns the result -> both calls end `success`, the model's next input holds the
  //   server's answer as is, the script's returned value is the server's `structuredContent` as is (the wrong-typed `tickets`), and the audit rows (the direct call's tool row and the
  //   run's from-code row in `codeCallRowsOf`) carry outcome `success`.
  // Rows (one scenario, two calls; literal expected values):
  //   A. direct call: history line `tool_result: search_tickets success`; the tool output the model saw contains the fault text `fixture fault: tickets is not a list`; audit
  //      row of the call: `search_tickets done success`.
  //   B. call from code: the `run_code` result is `success` and its value contains the same fault text (not a `tool_error`, not a transport failure); the from-code audit row
  //      is `<TRACKER_SERVER>/search_tickets success`.
  //   The "same class as without a shape" half is the literal `success`: the same fault on a tool without a shape ends `success` today (`toOutcome` reads no shape), so a second
  //   run on `search_logs` would restate it and is not written.
  // Catches: a future change that reuses one MCP client between `tools/list` and `tools/call`, asks for the list before the call, or passes `outputSchema` to the SDK - the SDK then
  //   validates the answer, a wrong-typed `tickets` becomes a `ProtocolError`, and the platform classifies it as a transport failure (outcome other than `success`, the script gets an
  //   error instead of the server's answer). Only this test (real SDK, real server, real shape in the stored list) turns red; the unit table and the audit tests never see the SDK.
  // @category: edge-case
  // @dependency: McpClient.callTool (real @modelcontextprotocol/client), toOutcome, scriptValueOf, run_code tool, CodeRunner (real process), ToolRunner.callFromCode, tool calls in `messages`, MCP fixture (tracker, fault schedule), ScriptedModel, Postgres
  // @complexity: medium
  it(
    'INT-2: AC-01.1, AC-04.1 the loaded search_tickets carries its shape in the description, and a search_tickets answer that does not match its declared shape is returned as is and ends success, both from a direct call and from callTool in run_code',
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
