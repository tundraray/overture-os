import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import type { AgentHistoryEntry, AgentTurnMessage } from '@overture-os/agents';
import {
  createLatch,
  createLibraryDouble,
  createScriptedModel,
  DEFAULT_USAGE,
  inputLines,
  modelError,
  scriptedSummary,
  SUMMARY_HEADING,
  type ScriptedReply,
} from '@overture-os/agents/testing';
import { parseSettingsValue } from '@overture-os/contracts';
import { conversations, settings as settingsTable } from '@overture-os/db';
import { newUser, waitFor } from '@overture-os/db/testing';

import {
  closeAll,
  createAgentsHarness,
  historyLines,
  historyOf,
  ledgerRowsOf,
  setRootRecord,
  TEST_MODEL_DEFAULT,
  testRecord,
  toolCallRowsOf,
  waitForTaskStatus,
  ZOMBIE_RUNTIME,
  type AgentsHarness,
} from './support/agentsHarness';
import { SEARCH_LOGS, WINDOW } from './support/logs-reader';
import { LOGS_SERVER } from './support/mcp-servers';

/** Bound of one in-process test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

const CONTEXT_LIMITS = {
  contextWindowTokens: 50_000,
  maxOutputTokens: 1000,
} as const;

const RECOVER_AGENT = 'int-3 a';
const OTHER_AGENT = 'int-3 c';

/** A recorded OpenAI overflow body (the harness provider is `openai_compatible`): code `context_length_exceeded`. */
const OVERFLOW_BODY = JSON.stringify({
  error: {
    message:
      "This model's maximum context length is 128000 tokens. However, your messages resulted in 131072 tokens.",
    type: 'invalid_request_error',
    param: 'messages',
    code: 'context_length_exceeded',
  },
});

/** Another 400 of the same provider: not an overflow. */
const OTHER_400_BODY = JSON.stringify({
  error: {
    message: 'Unrecognized request argument supplied: foo',
    type: 'invalid_request_error',
    param: null,
    code: null,
  },
});

/** The text of a data envelope as the model reads it. */
function escaped(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** The outputs of every tool result in a model input, in order. */
function toolOutputs(messages: readonly AgentTurnMessage[]): string[] {
  return messages.flatMap((message) =>
    message.role === 'tool'
      ? message.results.map((result) =>
          typeof result.output === 'string'
            ? result.output
            : JSON.stringify(result.output),
        )
      : [],
  );
}

/** The texts of the tool results of a history, in order. */
function resultTexts(history: readonly AgentHistoryEntry[]): string[] {
  return history.flatMap((entry) =>
    entry.kind === 'tool_result' ? [entry.content.text ?? ''] : [],
  );
}

describe('runtime-fixes / steps - an interrupted answer stays in the history, and an overflowing history is compacted once', () => {
  it(
    'interrupt and stop write the text the model had already written as one model_answer before the interrupted or stop mark; no text writes nothing; a half-written tool call is not kept',
    async () => {
      const ownerId = await newUser();
      const question = 'INT-1: second question';
      const questionLine = `user_message: ${question}`;

      // Rows A - Given: three agents, each answered its task and waits; the answer to the question is held
      // after its text (A1), before any part (A2), after its text with a tool call never finished (A3)
      const interruptModel = createScriptedModel();
      const textHeld = createLatch();
      const silentHeld = createLatch();
      const callHeld = createLatch();

      const rows = [
        {
          task: 'INT-1 A1: interrupted with text',
          held: textHeld,
          cut: {
            text: ['Beginning of ', 'the answer'],
            latchAfterText: textHeld,
          },
          partial: ['model_answer: Beginning of the answer []'],
        },
        {
          task: 'INT-1 A2: interrupted before any text',
          held: silentHeld,
          cut: { text: 'never streamed', latch: silentHeld },
          partial: [],
        },
        {
          task: 'INT-1 A3: interrupted with a started tool call',
          held: callHeld,
          cut: {
            text: ['Looking ', 'it up'],
            calls: [{ tool: 'list_agents', args: {} }],
            latchAfterText: callHeld,
          },
          partial: ['model_answer: Looking it up []'],
        },
      ];

      const scripts = rows.map((row) =>
        interruptModel.script({ task: row.task }, [
          { text: 'First answer.' },
          row.cut,
          { text: 'Answer after the interrupt.' },
        ]),
      );

      const interrupting = await createAgentsHarness({
        model: interruptModel,
        library: createLibraryDouble(),
        access: {},
        root: testRecord('int-1 interrupt'),
      });

      try {
        for (const [index, row] of rows.entries()) {
          const script = scripts[index];

          const { agentId } = await interrupting.sessions.start({
            ownerId,
            prompt: row.task,
            description: `interrupted agent ${index + 1}`,
          });

          await waitForTaskStatus(interrupting, agentId, ownerId, 'waiting');

          await interrupting.sessions.send({
            agentId,
            ownerId,
            text: question,
          });

          await row.held.reached();

          // When: the user interrupts the held answer
          expect(
            await interrupting.sessions.interrupt({ agentId, ownerId }),
          ).toBe('interrupted');

          // Then: at once after the command the question and the partial answer are in the history, before the mark
          const before = [
            `task: ${row.task}`,
            'model_answer: First answer. []',
            questionLine,
            ...row.partial,
          ];

          const atOnce = historyLines(
            await historyOf(interrupting, agentId, ownerId),
          );

          expect(atOnce.slice(0, before.length)).toEqual(before);
          expect(atOnce.slice(before.length)).toEqual([]);

          // Then: the step that took the interrupt writes the mark after it and calls no model
          await waitFor(
            () => historyOf(interrupting, agentId, ownerId),
            (entries) => historyLines(entries).at(-1) === 'event: interrupted',
            `the interrupted event of row ${index + 1}`,
          );

          await waitForTaskStatus(interrupting, agentId, ownerId, 'waiting');

          expect(
            historyLines(await historyOf(interrupting, agentId, ownerId)),
          ).toEqual([...before, 'event: interrupted']);

          expect(script.calls).toHaveLength(2);
          // Then: the tool call the model never finished is neither in the history nor in the audit
          expect(await toolCallRowsOf(interrupting.db, agentId)).toEqual([]);

          // When: the user writes again
          row.held.open();
          await interrupting.sessions.send({ agentId, ownerId, text: 'go on' });
          await script.called(3);
          await waitForTaskStatus(interrupting, agentId, ownerId, 'waiting');

          // Then: the model reads the question, its partial answer, the mark and the message, in that order
          const partialInput = row.partial.map((line) =>
            line.replace('model_answer: ', 'assistant: '),
          );

          expect(
            inputLines(script.calls[2]?.messages ?? []).slice(
              -(3 + partialInput.length),
            ),
          ).toEqual([
            `user: ${question}`,
            ...partialInput,
            'user: [event] interrupted',
            'user: go on',
          ]);

          expect(
            historyLines(await historyOf(interrupting, agentId, ownerId)),
          ).toEqual([
            ...before,
            'event: interrupted',
            'user_message: go on',
            'model_answer: Answer after the interrupt. []',
          ]);

          // Then: the aborted call is one ledger row, as before: three calls, three rows
          expect(
            await ledgerRowsOf(interrupting.db, ownerId, agentId),
          ).toHaveLength(3);
        }
      } finally {
        for (const row of rows) row.held.open();
        await interrupting.close();
      }

      // Row B - Given: root R started child C, answered and waits; C is held mid-answer on its task, and R mid-answer
      // on the user's question
      const library = createLibraryDouble();
      const childRecord = library.add(testRecord('int1-child'));
      const rootHeld = createLatch();
      const childHeld = createLatch();
      const stopModel = createScriptedModel();
      const rootTask = 'INT-1 B: root of the stopped tree';
      const childTask = 'INT-1 B: child of the stopped tree';

      const rootScript = stopModel.script({ task: rootTask }, [
        {
          calls: [
            {
              tool: 'start_agent',
              args: {
                agent: 'int1-child',
                description: 'stopped child',
                prompt: childTask,
              },
            },
          ],
        },
        { text: 'Child started.' },
        { text: ['Root ', 'partial'], latchAfterText: rootHeld },
      ]);

      stopModel.script({ task: childTask }, [
        { text: ['Child ', 'partial'], latchAfterText: childHeld },
      ]);

      const stopping = await createAgentsHarness({
        model: stopModel,
        library,
        access: {},
        root: testRecord('int-1 root', {
          tools: ['start_agent'],
          agents: [childRecord],
        }),
      });

      try {
        const { agentId: rootId } = await stopping.sessions.start({
          ownerId,
          prompt: rootTask,
          description: 'stopped root',
        });

        await rootScript.called(2);
        await waitForTaskStatus(stopping, rootId, ownerId, 'waiting');
        await childHeld.reached();

        const [childId] = (await toolCallRowsOf(stopping.db, rootId)).flatMap(
          (call) => (call.childTaskId === null ? [] : [call.childTaskId]),
        );

        if (childId === undefined) throw new Error('the root started no child');

        await stopping.sessions.send({
          agentId: rootId,
          ownerId,
          text: question,
        });

        await rootHeld.reached();

        // When: the user stops R
        const stoppedIds = await stopping.sessions.stop({
          agentId: rootId,
          ownerId,
        });

        // Then: R and C are stopped, and each history holds its text before its stop mark
        expect(stoppedIds.slice(0, 2)).toEqual([rootId, childId]);

        const expectedRoot = [
          `task: ${rootTask}`,
          'model_answer:  [start_agent]',
          'tool_result: start_agent success',
          'model_answer: Child started. []',
          questionLine,
          'model_answer: Root partial []',
          'event: stopped',
        ];

        const expectedChild = [
          `task: ${childTask}`,
          'model_answer: Child partial []',
          'event: stopped_with_parent',
        ];

        expect(
          historyLines(await historyOf(stopping, rootId, ownerId)),
        ).toEqual(expectedRoot);

        expect(
          historyLines(await historyOf(stopping, childId, ownerId)),
        ).toEqual(expectedChild);

        // Then: after the cut-off calls end, a reload of the history shows the same order
        rootHeld.open();
        childHeld.open();

        await waitFor(
          async () =>
            stopping.logs.filter(
              (record) =>
                record.message ===
                  'step result rejected: the attempt is no longer current' &&
                [rootId, childId].includes(String(record.fields.taskId)),
            ),
          (records) => records.length === 2,
          'the cut-off steps of R and C to be rejected',
        );

        expect(rootScript.calls).toHaveLength(3);

        expect(
          historyLines(await historyOf(stopping, rootId, ownerId)),
        ).toEqual(expectedRoot);

        expect(
          historyLines(await historyOf(stopping, childId, ownerId)),
        ).toEqual(expectedChild);
      } finally {
        rootHeld.open();
        childHeld.open();
        await stopping.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a step cut off by a restart or by the step time limit is repeated and the history keeps one answer, with no copy of the cut text',
    async () => {
      const ownerId = await newUser();
      const question = 'INT-2: second question';
      const questionLine = `user_message: ${question}`;

      // Row A - Given: on the zombie the agent answered its task and waits; the question's model step is held
      // after its text parts
      const restartTask = 'INT-2 A: answer, then lose the step';
      const restartHeld = createLatch();
      const restartModel = createScriptedModel();

      const restartScript = restartModel.script({ task: restartTask }, [
        { text: 'First answer.' },
        { text: ['Cut ', 'by the restart'], latchAfterText: restartHeld },
        { text: 'Answer after the restart.' },
      ]);

      const restartOptions = {
        model: restartModel,
        library: createLibraryDouble(),
        access: {},
        root: testRecord('int-2 restart'),
      };

      const harnesses: AgentsHarness[] = [];

      try {
        const zombie = await createAgentsHarness({
          ...restartOptions,
          runtimeConfig: ZOMBIE_RUNTIME,
        });

        harnesses.push(zombie);

        const { agentId } = await zombie.sessions.start({
          ownerId,
          prompt: restartTask,
          description: 'restarted agent',
        });

        await waitForTaskStatus(zombie, agentId, ownerId, 'waiting');
        await zombie.sessions.send({ agentId, ownerId, text: question });
        await restartHeld.reached();

        // When: the second instance starts, requeues the lost step and repeats it
        const restarted = await createAgentsHarness(restartOptions);
        harnesses.push(restarted);
        await restartScript.called(3);
        await waitForTaskStatus(restarted, agentId, ownerId, 'waiting');

        // Then: the question once, before the repeated step's answer; no copy of the cut text, no interrupt
        const expectedHistory = [
          `task: ${restartTask}`,
          'model_answer: First answer. []',
          questionLine,
          'model_answer: Answer after the restart. []',
        ];

        expect(
          historyLines(await historyOf(restarted, agentId, ownerId)),
        ).toEqual(expectedHistory);

        const repeatedInput = inputLines(
          restartScript.calls[2]?.messages ?? [],
        );

        expect(repeatedInput.slice(-2)).toEqual([
          'assistant: First answer. []',
          `user: ${question}`,
        ]);

        expect(
          repeatedInput.filter((line) => line === `user: ${question}`),
        ).toHaveLength(1);

        // When: the zombie's held call answers; Then: its result is rejected and the history is the same
        restartHeld.open();

        await waitFor(
          async () =>
            zombie.logs.filter(
              (record) =>
                record.message ===
                  'step result rejected: the attempt is no longer current' &&
                record.fields.taskId === agentId,
            ),
          (records) => records.length === 1,
          'the zombie step result to be rejected',
        );

        expect(
          historyLines(await historyOf(restarted, agentId, ownerId)),
        ).toEqual(expectedHistory);
      } finally {
        restartHeld.open();
        await closeAll(harnesses);
      }

      // Row B - Given: a step limit of 5 s; the agent answered its task and waits; the question's model step is
      // held after its text parts past the limit
      const limitTask = 'INT-2 B: answer, then run past the step limit';
      const limitHeld = createLatch();
      const limitModel = createScriptedModel();

      limitModel.script({ task: limitTask }, [
        { text: 'First answer.' },
        { text: ['Cut ', 'by the limit'], latchAfterText: limitHeld },
      ]);

      const limited = await createAgentsHarness({
        model: limitModel,
        library: createLibraryDouble(),
        access: {},
        root: testRecord('int-2 limit'),
        runtimeConfig: { stepMs: 5000 },
      });

      try {
        const { agentId } = await limited.sessions.start({
          ownerId,
          prompt: limitTask,
          description: 'limited agent',
        });

        await waitForTaskStatus(limited, agentId, ownerId, 'waiting');

        // When: the question's step runs past the limit
        await limited.sessions.send({ agentId, ownerId, text: question });

        const failed = await waitForTaskStatus(
          limited,
          agentId,
          ownerId,
          'failed',
        );

        // Then: the task failed by the limit; the question is in the history once, the cut text nowhere
        expect(failed.failure?.reason).toBe('step_timeout');
        const lines = historyLines(await historyOf(limited, agentId, ownerId));

        expect(lines.slice(0, 3)).toEqual([
          `task: ${limitTask}`,
          'model_answer: First answer. []',
          questionLine,
        ]);

        expect(lines.filter((line) => line === questionLine)).toHaveLength(1);

        expect(lines.filter((line) => line.includes('by the limit'))).toEqual(
          [],
        );

        expect(lines).not.toContain('event: interrupted');
      } finally {
        limitHeld.open();
        await limited.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a provider overflow compacts the history once with previews of long tool results and the agent goes on; a second overflow fails it with context_overflow; another 400 does not compact',
    async () => {
      const ownerId = await newUser();
      const overflow = () => modelError(400, undefined, OVERFLOW_BODY);

      // Three direct reads, each above `previewChars` and below `storeFromChars` (checked below): they come whole.
      const reads = {
        calls: [20, 25, 30].map((pageSize) => ({
          tool: SEARCH_LOGS,
          args: { ...WINDOW, pageSize },
        })),
      };

      const compactionHeld = createLatch();
      const model = createScriptedModel();
      const recoverTask = 'INT-3 A: overflow, then recover';
      // After a compaction the model no longer sees the task, so every row is its own agent and its script is keyed by that name.
      // The summaries are under the six headings: the step stores them as they are.
      const summaryA = scriptedSummary('A');
      const summaryA2 = scriptedSummary('A2');

      const recovering = model.script({ agent: RECOVER_AGENT }, [
        reads,
        overflow(),
        { text: summaryA, latch: compactionHeld },
        { text: 'answer after the overflow' },
        overflow(),
        { text: summaryA2 },
        { text: 'answer after the second overflow' },
      ]);

      const rowB: readonly {
        readonly agent: string;
        readonly task: string;
        readonly replies: readonly ScriptedReply[];
        readonly calls: number;
        readonly compactions: number;
      }[] = [
        {
          agent: 'int-3 b1',
          task: 'INT-3 B1: the call after the compaction overflows',
          replies: [
            reads,
            overflow(),
            { text: scriptedSummary('B1') },
            overflow(),
          ],
          calls: 4,
          compactions: 1,
        },
        {
          agent: 'int-3 b2',
          task: 'INT-3 B2: the compaction with the mark overflows',
          replies: [reads, overflow(), overflow()],
          calls: 3,
          compactions: 0,
        },
      ];

      const failingScripts = rowB.map((row) =>
        model.script({ agent: row.agent }, row.replies),
      );

      const otherTask = 'INT-3 C: another 400';

      const other = model.script({ agent: OTHER_AGENT }, [
        reads,
        modelError(400, undefined, OTHER_400_BODY),
      ]);

      const harness = await createAgentsHarness({
        model,
        access: { [ownerId]: [LOGS_SERVER] },
        contextLimits: { [TEST_MODEL_DEFAULT]: CONTEXT_LIMITS },
        root: testRecord(RECOVER_AGENT, { servers: [LOGS_SERVER] }),
      });

      const markOf = async (agentId: string) => {
        const [row] = await harness.db
          .select({
            overflowed: conversations.overflowed,
            lastInputTokens: conversations.lastInputTokens,
          })
          .from(conversations)
          .where(eq(conversations.id, agentId));

        return row;
      };

      const start = async (agent: string, task: string) => {
        await setRootRecord(
          harness.library,
          testRecord(agent, { servers: [LOGS_SERVER] }),
        );

        return (
          await harness.sessions.start({
            ownerId,
            prompt: task,
            description: 'overflowing agent',
          })
        ).agentId;
      };

      try {
        const [settingsRow] = await harness.db
          .select({ value: settingsTable.value })
          .from(settingsTable)
          .where(eq(settingsTable.key, 'tool_result_settings'));

        const { previewChars, storeFromChars } = parseSettingsValue(
          'tool_result_settings',
          settingsRow?.value,
        );

        // Row A - When: the call after three long direct results overflows
        const recoverId = await start(RECOVER_AGENT, recoverTask);
        await compactionHeld.reached();

        // Then: the step committed with the mark and the provider's count of the reads' call; the conversation goes on
        expect(await markOf(recoverId)).toEqual({
          overflowed: true,
          lastInputTokens: DEFAULT_USAGE.inputTokens,
        });

        const texts = resultTexts(await historyOf(harness, recoverId, ownerId));
        expect(texts).toHaveLength(3);

        for (const text of texts) {
          expect(text.length).toBeGreaterThan(previewChars);
          expect(text.length).toBeLessThanOrEqual(storeFromChars);
        }

        compactionHeld.open();
        await recovering.called(4);
        await waitForTaskStatus(harness, recoverId, ownerId, 'waiting');

        // Then: the overflowing call carried the results whole, the compaction call their starts with the cut
        // count, and the history keeps them whole for the user
        const [, overflowed, compacting, afterCompaction] = recovering.calls;

        expect(toolOutputs(overflowed?.messages ?? [])).toEqual(
          texts.map((text) => expect.stringContaining(escaped(text))),
        );

        const previews = toolOutputs(compacting?.messages ?? []);

        expect(previews).toEqual(
          texts.map((text) =>
            expect.stringContaining(
              escaped(
                `${text.slice(0, previewChars)}\nresult cut by ${text.length - previewChars} characters`,
              ),
            ),
          ),
        );

        for (const [index, preview] of previews.entries()) {
          expect(preview).not.toContain(escaped(texts[index] ?? ''));
        }

        expect(
          resultTexts(await historyOf(harness, recoverId, ownerId)),
        ).toEqual(texts);

        // Then: the next model call reads the summary, and the answer clears the mark
        expect(inputLines(afterCompaction?.messages ?? []).slice(0, 2)).toEqual(
          [
            `user: ${SUMMARY_HEADING}\n<data source="summary of the earlier history" author="agents">\n${summaryA}\n</data>`,
            'user: [event] compacted',
          ],
        );

        expect(
          historyLines(await historyOf(harness, recoverId, ownerId)).slice(-3),
        ).toEqual([
          `compaction: ${summaryA}`,
          'event: compacted',
          'model_answer: answer after the overflow []',
        ]);

        expect((await markOf(recoverId))?.overflowed).toBe(false);

        // When: a later call overflows again; Then: it is a first overflow again, compacted, not a failure
        await harness.sessions.send({
          agentId: recoverId,
          ownerId,
          text: 'one more question',
        });

        await recovering.called(7);
        await waitForTaskStatus(harness, recoverId, ownerId, 'waiting');

        expect(
          historyLines(await historyOf(harness, recoverId, ownerId)).slice(-4),
        ).toEqual([
          'user_message: one more question',
          `compaction: ${summaryA2}`,
          'event: compacted',
          'model_answer: answer after the second overflow []',
        ]);

        expect((await markOf(recoverId))?.overflowed).toBe(false);

        // Row B - When: the overflow comes back after the compaction, or the compaction itself overflows
        for (const [index, row] of rowB.entries()) {
          const agentId = await start(row.agent, row.task);

          const failed = await waitForTaskStatus(
            harness,
            agentId,
            ownerId,
            'failed',
          );

          // Then: the agent fails with context_overflow after at most one compaction, with no call after the last overflow
          expect(failed.failure?.reason).toBe('context_overflow');
          expect(failingScripts[index]?.calls).toHaveLength(row.calls);

          const lines = historyLines(
            await historyOf(harness, agentId, ownerId),
          );

          expect(
            lines.filter((line) => line.startsWith('compaction: ')),
          ).toHaveLength(row.compactions);

          expect(lines.at(-1)).toBe('event: failed context_overflow');
        }

        // Row C - When: another 400 answers the call after the reads
        const otherId = await start(OTHER_AGENT, otherTask);

        const ended = await waitForTaskStatus(
          harness,
          otherId,
          ownerId,
          'failed',
        );

        // Then: the agent fails as today: no compaction call, no mark
        expect(ended.failure?.reason).toBe('model_error');
        expect(other.calls).toHaveLength(2);

        const otherLines = historyLines(
          await historyOf(harness, otherId, ownerId),
        );

        expect(
          otherLines.filter((line) => line.startsWith('compaction: ')),
        ).toEqual([]);

        expect(otherLines.at(-1)).toBe('event: failed model_error');
        expect((await markOf(otherId))?.overflowed).toBe(false);
      } finally {
        compactionHeld.open();
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
