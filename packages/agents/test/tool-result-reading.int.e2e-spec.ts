import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type { AgentHistoryEntry } from '@overture-os/agents';
import { createScriptedModel, type Script } from '@overture-os/agents/testing';
import { rememberSecret } from '@overture-os/common';
import { parseSettingsValue } from '@overture-os/contracts';
import {
  createDatabase,
  settings as settingsTable,
  toolResults,
} from '@overture-os/db';
import { databaseUrl, newUser, waitFor } from '@overture-os/db/testing';
import {
  createFixtureFiles,
  FIXTURE_SHARED_TOKEN,
  startFixtureProcess,
} from '@overture-os/mcp-fixture';

import { McpClient } from '../src/mcp/calls/mcp-client';
import { RESULT_NOT_FOUND } from '../src/tools/results/large-result';

import {
  createAgentsHarness,
  escaped,
  historyLines,
  historyOf,
  testRecord,
  toolOutputOf,
  waitForTaskStatus,
  type AgentsHarness,
} from './support/agentsHarness';
import {
  ONE_RECORD,
  runCode,
  SEARCH_LOGS,
  toolCallIdOf,
  WINDOW,
} from './support/logs-reader';
import { LOGS_SERVER } from './support/mcp-servers';

/** Bound of one in-process test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

/** What the masker writes in place of a secret. */
const REDACTED = '[redacted]';

/** The answer of a reading tool to a callId that is missing or not the caller's. */
const NOT_FOUND = RESULT_NOT_FOUND;

/** The settings row, read once before the tests. */
interface Settings {
  readonly storeFromChars: number;
  readonly previewChars: number;
}

/** What the fixture answers the two direct calls with, as the platform stores them (the secret masked). */
interface Expected {
  readonly settings: Settings;
  /** The 32-hex `traceId` of the window's first record, remembered as a secret. */
  readonly secret: string;
  /** The stored text of `search_logs` on {@link WINDOW}. */
  readonly bigText: string;
  /** The stored text of `search_logs` on {@link ONE_RECORD}. */
  readonly smallText: string;
  /** The records of the answer on {@link WINDOW}. */
  readonly bigRecords: number;
}

/** The text and the value the fixture answers `search_logs` with `args`, asked over its shared-token path. */
async function fixtureAnswer(
  url: string,
  args: Readonly<Record<string, unknown>>,
) {
  const response = await new McpClient().callTool({
    url,
    auth: { mode: 'shared', token: async () => FIXTURE_SHARED_TOKEN },
    timeoutMs: 30_000,
    request: { name: 'search_logs', arguments: args },
  });

  if (response.kind !== 'result') {
    throw new Error(`The fixture did not answer search_logs: ${response.kind}`);
  }

  const [block] = response.result.content;
  if (block?.type !== 'text') {
    throw new Error('The fixture answered search_logs without a text block');
  }

  const value = response.result.structuredContent as {
    records: { traceId: string }[];
  };

  return { text: block.text, value };
}

/** Reads the `tool_result_settings` key and the two answers, remembers the secret and checks what the tests rely on. */
async function prepare(): Promise<Expected> {
  const database = createDatabase({
    connectionString: databaseUrl(),
    poolMax: 1,
  });

  let settings: Settings | undefined;

  try {
    const [row] = await database.db
      .select({ value: settingsTable.value })
      .from(settingsTable)
      .where(eq(settingsTable.key, 'tool_result_settings'));

    if (row !== undefined) {
      settings = parseSettingsValue('tool_result_settings', row.value);
    }
  } finally {
    await database.close();
  }

  if (settings === undefined) {
    throw new Error('settings has no tool_result_settings row');
  }

  const fixture = await startFixtureProcess(
    createFixtureFiles('tool-result-reading'),
  );

  try {
    const big = await fixtureAnswer(fixture.sharedUrl('logs'), WINDOW);
    const small = await fixtureAnswer(fixture.sharedUrl('logs'), ONE_RECORD);
    const secret = big.value.records[0]?.traceId;
    if (secret === undefined) throw new Error('The window has no record');

    rememberSecret(secret);

    const expected: Expected = {
      settings,
      secret,
      bigText: big.text.replaceAll(secret, REDACTED),
      smallText: small.text.replaceAll(secret, REDACTED),
      bigRecords: big.value.records.length,
    };

    // Preconditions: the big answer goes by reference and its secret falls inside the start the preview shows; the
    // small one comes whole
    expect(expected.bigText.length).toBeGreaterThan(settings.storeFromChars);

    expect(
      expected.bigText.indexOf(REDACTED) + REDACTED.length,
    ).toBeLessThanOrEqual(settings.previewChars / 2);

    expect(expected.smallText.length).toBeLessThanOrEqual(
      settings.storeFromChars,
    );

    return expected;
  } finally {
    await fixture.stop();
  }
}

/** The stored rows of an agent's calls, by `callId`. */
async function storedRowsOf(harness: AgentsHarness, agentId: string) {
  const rows = await harness.db
    .select({
      callId: toolResults.callId,
      text: toolResults.text,
      value: toolResults.value,
    })
    .from(toolResults)
    .where(eq(toolResults.conversationId, agentId));

  return new Map(rows.map((row) => [row.callId, row]));
}

/** The history entry of one tool call's result. */
function resultOf(history: readonly AgentHistoryEntry[], callId: string) {
  const entry = history.find(
    (candidate) =>
      candidate.kind === 'tool_result' && candidate.content.callId === callId,
  );

  if (entry?.kind !== 'tool_result') {
    throw new Error(`The history holds no result of call ${callId}`);
  }

  return entry.content;
}

/** Waits until the agent's history ends with the model's answer `text` and the agent waits. */
async function untilAnswered(
  harness: AgentsHarness,
  agentId: string,
  ownerId: string,
  text: string,
): Promise<void> {
  await waitFor(
    () => historyOf(harness, agentId, ownerId),
    (history) => {
      const last = history.at(-1);
      return last?.kind === 'model_answer' && last.content.text === text;
    },
    `the last answer "${text}" of agent ${agentId}`,
  );

  await waitForTaskStatus(harness, agentId, ownerId, 'waiting');
}

/** A `read_tool_result` call of a scripted answer. */
function readCall(callId: string, offset: number) {
  return { tool: 'read_tool_result', args: { callId, offset } };
}

/** A `search_tool_result` call of a scripted answer. */
function searchCall(callId: string, pattern: string) {
  return { tool: 'search_tool_result', args: { callId, pattern } };
}

function valueScript(callId: string): string {
  return [
    `const value = await readResult(${JSON.stringify(callId)});`,
    'return { records: value.records.length, firstTrace: value.records[0].traceId };',
  ].join('\n');
}

let expected: Expected;

beforeAll(async () => {
  expected = await prepare();
}, TEST_TIMEOUT_MS);

describe('a large result - the wrapper, readResult, the mask', () => {
  it(
    'the model gets the wrapper, a script reads the whole value, and no known secret gets through',
    async () => {
      // Given: a user whose agent reads the payment logs; the scripted model reads the stored result in a script
      const ownerId = await newUser();
      const prompt = 'Read the large payment log page';
      const done = 'Read in full';
      const model = createScriptedModel();

      const script: Script = model.script({ task: prompt }, [
        {
          calls: [
            { tool: SEARCH_LOGS, args: WINDOW },
            { tool: SEARCH_LOGS, args: ONE_RECORD },
          ],
        },
        () => ({
          calls: [
            runCode('The full result', valueScript(toolCallIdOf(script, 0, 0))),
          ],
        }),
        { text: done },
      ]);

      const harness = await createAgentsHarness({
        model,
        access: { [ownerId]: [LOGS_SERVER] },
        root: testRecord('reader', { servers: [LOGS_SERVER] }),
      });

      try {
        // When: the agent works to the end of its turn
        const { agentId } = await harness.sessions.start({
          ownerId,
          prompt,
          description: 'reader',
        });

        await untilAnswered(harness, agentId, ownerId, done);
        const bigId = toolCallIdOf(script, 0, 0);
        const smallId = toolCallIdOf(script, 0, 1);
        const { settings, secret, bigText, smallText } = expected;

        // Then: the store holds the whole masked text of both direct calls and nothing else
        const rows = await storedRowsOf(harness, agentId);
        expect([...rows.keys()].sort()).toEqual([bigId, smallId].sort());
        expect(rows.get(bigId)?.text).toBe(bigText);
        expect(rows.get(smallId)?.text).toBe(smallText);

        // Then: the next model input holds the wrapper of the long answer - its size, its callId, the preview of its start and
        // end, the way to read it - and nothing between them; the short answer whole
        const headChars = Math.ceil(settings.previewChars / 2);
        const tailChars = Math.floor(settings.previewChars / 2);
        const seen = script.calls[1]?.messages ?? [];
        const wrapper = toolOutputOf(seen, bigId);

        expect(
          wrapper.startsWith(
            `<data source="tool search_logs" author="${LOGS_SERVER}">\n` +
              `[stored result] Output too large: ${bigText.length} characters. The full output is stored under callId &quot;${bigId}&quot;.\n` +
              `Preview (first ${headChars} and last ${tailChars} characters):\n${escaped(bigText.slice(0, headChars))}\n` +
              `[${bigText.length - settings.previewChars} characters left out]\n${escaped(bigText.slice(-tailChars))}\n[end of preview]\n`,
          ),
        ).toBe(true);

        expect(wrapper).toContain(
          `read_tool_result (callId &quot;${bigId}&quot;`,
        );

        expect(wrapper).toContain(`readResult(&quot;${bigId}&quot;)`);
        expect(wrapper).toContain('read the whole content in sequential parts');
        const middle = Math.floor(bigText.length / 2);

        expect(wrapper).not.toContain(
          escaped(bigText.slice(middle, middle + 200)),
        );

        expect(toolOutputOf(seen, smallId)).toBe(
          `<data source="tool search_logs" author="${LOGS_SERVER}">\n${escaped(smallText)}\n</data>`,
        );

        // Then: the script read the whole stored value by the callId: every record, the secret masked in it too
        const history = await historyOf(harness, agentId, ownerId);

        expect(resultOf(history, toolCallIdOf(script, 1)).text).toBe(
          JSON.stringify({
            records: expected.bigRecords,
            firstTrace: REDACTED,
          }),
        );

        // Then: the known secret reached no model input, no history entry, no stored text or value and no log
        // record; the wrapper's preview carries the mask in its place
        expect(wrapper).toContain(REDACTED);
        expect(JSON.stringify(model.calls)).not.toContain(secret);
        expect(JSON.stringify(history)).not.toContain(secret);
        expect(JSON.stringify([...rows.values()])).not.toContain(secret);
        expect(JSON.stringify(harness.logs)).not.toContain(secret);
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});

describe("a callId that is not the caller's reads as a missing one", () => {
  it(
    'read_tool_result and search_tool_result answer a foreign session, a foreign owner and an invented callId alike',
    async () => {
      // Given: A's first agent read the window directly, so its large result is stored under its callId
      const userA = await newUser();
      const userB = await newUser();
      const model = createScriptedModel();

      const storing = model.script({ task: 'A stores a large result' }, [
        { calls: [{ tool: SEARCH_LOGS, args: WINDOW }] },
        { text: 'A has read' },
      ]);

      const probe = () => {
        const foreign = toolCallIdOf(storing, 0);
        return {
          calls: [
            readCall(foreign, 1),
            searchCall(foreign, 'payment'),
            readCall('call-invented', 1),
            searchCall('call-invented', 'payment'),
          ],
        };
      };

      const probes = {
        otherSession: model.script({ task: 'A reads from another session' }, [
          probe,
          { text: 'another session' },
        ]),
        otherOwner: model.script({ task: 'B reads what A stored' }, [
          probe,
          { text: 'another user' },
        ]),
      };

      const harness = await createAgentsHarness({
        model,
        access: { [userA]: [LOGS_SERVER], [userB]: [LOGS_SERVER] },
        root: testRecord('reader', { servers: [LOGS_SERVER] }),
      });

      const start = async (ownerId: string, prompt: string) =>
        (
          await harness.sessions.start({
            ownerId,
            prompt,
            description: 'reader',
          })
        ).agentId;

      try {
        const storingId = await start(userA, 'A stores a large result');
        await untilAnswered(harness, storingId, userA, 'A has read');
        const foreign = toolCallIdOf(storing, 0);

        expect([...(await storedRowsOf(harness, storingId)).keys()]).toEqual([
          foreign,
        ]);

        // When: A's second agent and B's agent read and search by that callId and by an invented one
        const readers = [
          {
            ownerId: userA,
            script: probes.otherSession,
            agentId: await start(userA, 'A reads from another session'),
            done: 'another session',
          },
          {
            ownerId: userB,
            script: probes.otherOwner,
            agentId: await start(userB, 'B reads what A stored'),
            done: 'another user',
          },
        ];

        for (const reader of readers) {
          await untilAnswered(
            harness,
            reader.agentId,
            reader.ownerId,
            reader.done,
          );
        }

        // Then: each agent's model got the same answer for the foreign callId as for the invented one: `tool_error`, "result not found"
        const missingRead = `<data source="tool read_tool_result" author="agents">\n[tool_error]\n${NOT_FOUND}\n</data>`;
        const missingSearch = `<data source="tool search_tool_result" author="agents">\n[tool_error]\n${NOT_FOUND}\n</data>`;

        for (const reader of readers) {
          const seen = reader.script.calls[1]?.messages ?? [];

          expect(
            [0, 1, 2, 3].map((position) =>
              toolOutputOf(seen, toolCallIdOf(reader.script, 0, position)),
            ),
          ).toEqual([missingRead, missingSearch, missingRead, missingSearch]);

          expect(
            historyLines(
              await historyOf(harness, reader.agentId, reader.ownerId),
            ).slice(2, 6),
          ).toEqual([
            'tool_result: read_tool_result tool_error',
            'tool_result: search_tool_result tool_error',
            'tool_result: read_tool_result tool_error',
            'tool_result: search_tool_result tool_error',
          ]);
        }

        // Then: every lookup of the two agents found nothing, and nothing of theirs was stored
        const lookups = harness.logs.filter(
          (record) =>
            record.message === 'stored result read' ||
            record.message === 'stored result searched',
        );

        expect(lookups.map((record) => record.fields.found)).toEqual(
          Array.from({ length: 8 }, () => false),
        );

        for (const reader of readers) {
          expect((await storedRowsOf(harness, reader.agentId)).size).toBe(0);
        }
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
