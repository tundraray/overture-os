import { describe, expect, it } from 'vitest';

import {
  createLatch,
  createLibraryDouble,
  createScriptedModel,
  inputLines,
  type RecordedModelCall,
  type ScriptedModel,
  type ScriptedToolCall,
} from '@overture-os/agents/testing';
import type { LogRecord } from '@overture-os/common/testing';
import { newUser, waitFor } from '@overture-os/db/testing';

import {
  closeAll,
  createAgentsHarness,
  historyLines,
  historyOf,
  setRootRecord,
  startedChild,
  TEST_MODEL_CHOSEN,
  TEST_MODEL_DEFAULT,
  testRecord,
  waitForTaskStatus,
  ZOMBIE_RUNTIME,
  type AgentsHarness,
} from './support/agentsHarness';

/** Bound of one in-process test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

/** A built-in call that needs no server; a record without `list_agents` in its tools gets it refused. */
const LIST_AGENTS: ScriptedToolCall = { tool: 'list_agents', args: {} };

/** A `start_agent` call of a scripted answer: `agent` is a record's name or `fork`. */
function startAgent(args: {
  agent: string;
  description: string;
  prompt: string;
}): ScriptedToolCall {
  return { tool: 'start_agent', args };
}

/**
 * The scripted model with `lineOf`, which gives a call as `<prompt> | <model> | <tool>, …`, the prompt being the
 * record's own text before the package's preamble.
 */
function withPrompts(scripted: ScriptedModel): {
  readonly model: ScriptedModel;
  readonly lineOf: (call: RecordedModelCall | undefined) => string;
} {
  return {
    model: scripted,
    lineOf: (call) => {
      if (call === undefined) return 'no call';

      const prompt = promptOf(call);
      return `${prompt} | ${call.model} | ${call.toolNames.join(', ')}`;
    },
  };
}

/** Log records of an instance whose late step result for the task was refused (the attempt was taken over). */
function notCurrentLogsOf(harness: AgentsHarness, taskId: string): LogRecord[] {
  return harness.logs.filter(
    (record) =>
      record.fields.taskId === taskId &&
      record.message.endsWith('the attempt is no longer current'),
  );
}

/** The record's own prompt after the optional core policy, before the dynamic blocks. */
function promptOf(call: RecordedModelCall | undefined): string {
  const blocks = (call?.instructions ?? '').split('\n\n');
  return blocks[0]?.startsWith('Core working policy (defaults;')
    ? (blocks[1] ?? '')
    : (blocks[0] ?? '');
}

describe('library agents at run time: agents package (real runtime + Postgres, scripted model, library double)', () => {
  it(
    'a started agent keeps the version it started on across an edit of its record and of the chat and a server restart, while the next start, a new conversation and a restart from scratch take the new version',
    async () => {
      // Given: Anna's agent R in version 1 (no tools, the default model), shared with Boris and offered in the chat;
      // Boris's root on chat version 1 starts R; the child's first model call will be held
      const anya = await newUser();
      const boris = await newUser();
      const library = createLibraryDouble();

      const recordR = testRecord('log digest', {
        ownerId: anya,
        everyone: false,
        viewers: [boris],
        prompt: 'Digest prompt, version 1.',
      });

      const recordId = library.add(recordR);
      const childHeld = createLatch();
      const { model, lineOf } = withPrompts(createScriptedModel());

      const firstAsk = model.script(
        { task: 'Run the digest' },
        [
          {
            calls: [
              startAgent({
                agent: 'log digest',
                description: 'digest one',
                prompt: 'Digest task',
              }),
            ],
          },
        ],
        { thereafter: { text: 'noted' } },
      );

      const secondAsk = model.script(
        { task: 'Run the digest again' },
        [
          {
            calls: [
              startAgent({
                agent: 'log digest',
                description: 'digest two',
                prompt: 'Second digest task',
              }),
            ],
          },
        ],
        { thereafter: { text: 'noted' } },
      );

      const digest = model.script({ task: 'Digest task' }, [
        { calls: [LIST_AGENTS], latch: childHeld },
        { calls: [LIST_AGENTS] },
        { text: 'report of the first digest' },
        { text: 'report of the restarted digest' },
      ]);

      const secondDigest = model.script({ task: 'Second digest task' }, [
        { text: 'report of the second digest' },
      ]);

      const newConversation = model.script({ task: 'A new conversation' }, [
        { text: 'hello' },
      ]);

      const options = { model, library, access: {} };
      const harnesses: AgentsHarness[] = [];

      try {
        // Instance A: one slot, a sweeper that never passes again
        const zombie = await createAgentsHarness({
          ...options,
          root: testRecord('chat', {
            prompt: 'Chat prompt, version 1.',
            tools: ['start_agent'],
          }),
          runtimeConfig: ZOMBIE_RUNTIME,
        });

        harnesses.push(zombie);

        const { agentId: rootId } = await zombie.sessions.start({
          ownerId: boris,
          prompt: 'Run the digest',
          description: 'conversation before the edit',
        });

        const firstChildId = await startedChild(zombie, rootId);
        await childHeld.reached();

        // When: Anna saves version 2 of R (another prompt, a tool, another model) and the administrator edits
        // the chat record while the child's call is held
        library.edit(recordId, {
          body: {
            kind: 'agent',
            content: {
              ...recordR.content,
              prompt: 'Digest prompt, version 2.',
              tools: ['list_agents'],
              model: TEST_MODEL_CHOSEN,
            },
          },
        });

        await setRootRecord(
          library,
          testRecord('chat', {
            prompt: 'Chat prompt, version 2.',
            tools: ['start_agent'],
          }),
        );

        // When: instance B starts, requeues the held step as a lost one and takes it over; then A's held call answers
        const restarted = await createAgentsHarness(options);
        harnesses.push(restarted);
        await waitForTaskStatus(restarted, firstChildId, boris, 'completed');
        // The root takes the child's report on B while A's only slot is still held
        await firstAsk.called(2);
        await waitForTaskStatus(restarted, rootId, boris, 'waiting');
        childHeld.open();

        await waitFor(
          () => notCurrentLogsOf(zombie, firstChildId),
          (records) => records.length > 0,
          'the late step result of instance A to be refused',
        );

        // Instance A is the dead process: one process executes steps, so its workers stop here. Left running, its
        // freed slot claims the root's next step on the object A kept from before the takeover, and B's sweeper
        // requeues that step as a lost one.
        await zombie.runtime.stop();

        // Then: every call of the first child, on A before the takeover and on B after it, ran on version 1 -
        // its prompt, its (empty) tool set, its model - and the call of the tool only version 2 has was refused
        expect(digest.calls.map(lineOf)).toEqual([
          `Digest prompt, version 1. | ${TEST_MODEL_DEFAULT} | task_create, task_update, task_get, task_list, ask_user, read_skill, read_tool_result, search_tool_result, read_file, save_file, run_code, load_tools`,
          `Digest prompt, version 1. | ${TEST_MODEL_DEFAULT} | task_create, task_update, task_get, task_list, ask_user, read_skill, read_tool_result, search_tool_result, read_file, save_file, run_code, load_tools`,
          `Digest prompt, version 1. | ${TEST_MODEL_DEFAULT} | task_create, task_update, task_get, task_list, ask_user, read_skill, read_tool_result, search_tool_result, read_file, save_file, run_code, load_tools`,
        ]);

        expect(
          historyLines(await historyOf(restarted, firstChildId, boris)),
        ).toEqual([
          'task: Digest task',
          'model_answer:  [list_agents]',
          'tool_result: list_agents refused tool_not_in_definition',
          'model_answer: report of the first digest []',
        ]);

        // When: Boris's root, created before the chat edit, gets a message and starts R again
        await restarted.sessions.send({
          agentId: rootId,
          ownerId: boris,
          text: 'Run the digest again',
        });

        const secondChildId = await startedChild(restarted, rootId, 2);
        await waitForTaskStatus(restarted, secondChildId, boris, 'completed');

        // Then: the second child runs on version 2; the run origins say 1 and 2
        expect(secondDigest.calls.map(lineOf)).toEqual([
          `Digest prompt, version 2. | ${TEST_MODEL_CHOSEN} | list_agents, read_agent_history, task_create, task_update, task_get, task_list, ask_user, read_skill, read_tool_result, search_tool_result, read_file, save_file, run_code, load_tools`,
        ]);

        const firstView = await restarted.sessions.get(firstChildId, boris);
        const secondView = await restarted.sessions.get(secondChildId, boris);

        expect([firstView.origin?.recordId, firstView.origin?.version]).toEqual(
          [recordId, 1],
        );

        expect([
          secondView.origin?.recordId,
          secondView.origin?.version,
        ]).toEqual([recordId, 2]);

        // Then: the old conversation answered every message, the one after the edit too, on chat version 1
        expect(lineOf(secondAsk.calls[0]).split(' | ')[0]).toBe(
          'Chat prompt, version 1.',
        );

        expect(
          new Set(
            [...firstAsk.calls, ...secondAsk.calls].map(
              (call) => lineOf(call).split(' | ')[0],
            ),
          ),
        ).toEqual(new Set(['Chat prompt, version 1.']));

        // When: the finished first child is restarted from scratch
        const { agentId: restartId } = await restarted.sessions.restart({
          agentId: firstChildId,
          ownerId: boris,
        });

        await waitForTaskStatus(restarted, restartId, boris, 'completed');

        // Then: a new agent under the same root on version 2, asked of the library for Boris
        expect(lineOf(digest.calls[3])).toBe(
          `Digest prompt, version 2. | ${TEST_MODEL_CHOSEN} | list_agents, read_agent_history, task_create, task_update, task_get, task_list, ask_user, read_skill, read_tool_result, search_tool_result, read_file, save_file, run_code, load_tools`,
        );

        expect(inputLines(digest.calls[3]?.messages ?? [])).toEqual([
          'user: Digest task',
        ]);

        const restartView = await restarted.sessions.get(restartId, boris);

        expect([restartView.parentId, restartView.origin?.version]).toEqual([
          rootId,
          2,
        ]);

        expect(library.resolveCalls.at(-1)).toEqual({
          viewerId: boris,
          recordId,
        });

        // When: Boris opens a new conversation after the chat edit
        await restarted.sessions.start({
          ownerId: boris,
          prompt: 'A new conversation',
          description: 'conversation after the edit',
        });

        await newConversation.called(1);

        // Then: it runs on chat version 2
        expect(lineOf(newConversation.calls[0]).split(' | ')[0]).toBe(
          'Chat prompt, version 2.',
        );
      } finally {
        childHeld.open();
        await closeAll(harnesses);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
