import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import {
  createLibraryDouble,
  createScriptedModel,
  type LibraryDouble,
} from '@overture-os/agents/testing';
import { conversations } from '@overture-os/db';
import { newUser, waitFor, type Database } from '@overture-os/db/testing';

import {
  createAgentsHarness,
  START_TEST_DEEP_AGENT,
  taskCall,
  TEST_MODEL_CHOSEN,
  TEST_MODEL_DEFAULT,
  testDeepAgent,
  testRecord,
  testSubagent,
  toolCallRowsOf,
  waitForTaskStatus,
  type AgentsHarness,
} from './support/agentsHarness';

/** Bound of one in-process test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 180_000;

/** The model of a version, when it has one (the harness's system model is {@link TEST_MODEL_DEFAULT}). */
const MODEL_A = TEST_MODEL_CHOSEN;
const MODEL_B = TEST_MODEL_CHOSEN;
const MODEL_C = TEST_MODEL_DEFAULT;

/** A conversation as this file reads it: the start's stored values. */
interface Stored {
  readonly name: string;
  readonly subagent: string | null;
  readonly model: string;
  readonly agentVersionId: string;
  readonly parentId: string | null;
  readonly startCallId: string | null;
}

const STORED_COLUMNS = {
  name: conversations.name,
  subagent: conversations.subagent,
  model: conversations.model,
  agentVersionId: conversations.agentVersionId,
  parentId: conversations.parentId,
  startCallId: conversations.startCallId,
};

/** The stored values of the conversations under `parentId`, by name. */
function childrenOf(db: Database, parentId: string): Promise<Stored[]> {
  return db
    .select(STORED_COLUMNS)
    .from(conversations)
    .where(eq(conversations.parentId, parentId))
    .orderBy(asc(conversations.name));
}

async function storedOf(db: Database, id: string): Promise<Stored> {
  const [row] = await db
    .select(STORED_COLUMNS)
    .from(conversations)
    .where(eq(conversations.id, id));

  if (row === undefined) throw new Error(`No conversation ${id}`);

  return row;
}

/** The active version of the double's record `recordId` as `viewerId` resolves it. */
async function activeVersionOf(
  library: LibraryDouble,
  viewerId: string,
  recordId: string,
): Promise<string> {
  const record = await library.resolve(viewerId, recordId);
  if (record === null) throw new Error(`Record ${recordId} is not visible`);

  return record.versionId;
}

/** Waits until the agent has started its first child and returns it with the id of the call that started it. */
async function firstChildOf(
  harness: AgentsHarness,
  agentId: string,
): Promise<{ childId: string; startCallId: string }> {
  const calls = await waitFor(
    () => toolCallRowsOf(harness.db, agentId),
    (rows) => rows.some((row) => row.childTaskId !== null),
    `a child of agent ${agentId}`,
  );

  for (const { callId, childTaskId } of calls) {
    if (childTaskId !== null) {
      return { childId: childTaskId, startCallId: callId };
    }
  }

  throw new Error(`agent ${agentId} started no child`);
}

describe('data-model / agents: a child takes its model, version, name and parent link from the right place and runs on them', () => {
  // AC: "A child's conversation whose agent has no model set gets the parent conversation's model; a root gets the system model; a root without a system
  //   model gets the refusal `model_not_configured`." (the stored-value and model-call half)
  // AC: "A deep agent that called `task` with a name not from its team starts the general subagent under this name
  // instead of a refusal."
  // AC: a child names its parent conversation and the tool call that started it, a restart copies the call,
  //   a root has neither.
  // Behavior: a chat runs on model A and starts an agent without its own model; another chat runs on the system model
  // and starts a deep
  //   agent with model B, which runs a team member without a model, a member with model C and a call with a name
  //   outside the team -> each
  //   child conversation row stores the resolved `model`, the version it stands on, its `name` and `subagent`, and its
  //   first model call uses
  //   that stored model.
  // Catches: an agent without a model that still runs on the system default instead of the parent's model (R19 not
  // applied on one of the
  //   paths), a stored model different from the one the model call uses, a `task` with an unknown name that is refused,
  //   a temporary
  //   subagent stored under a wrong version or name, and a starter or a restart that writes the child without the
  //   starting call or with
  //   a wrong one (the link the web and the parent report rely on).
  // @category: core-functionality
  // @dependency: AgentStepHandler, resolveStart, start_agent / start_test_deep_agent / task, ConversationsRepository,
  // Postgres, ScriptedModel
  // @complexity: medium
  it(
    'every start path stores the parent, the starting call, the version, name, subagent and the model of the chain (member, then parent, then system), a task with an unknown name starts a general subagent under that name, a restart copies the starting call, and the first model call uses the stored model',
    async () => {
      const ownerId = await newUser();

      // Row "start_agent": the chat on model A starts an agent without a model -> the child stores A, not the system model
      {
        const library = createLibraryDouble();
        const helperId = library.add(testRecord('helper', { model: null }));
        const model = createScriptedModel();

        model.script(
          { task: 'Start the helper' },
          [
            {
              calls: [
                {
                  tool: 'start_agent',
                  args: {
                    agent: 'helper',
                    description: 'helper',
                    prompt: 'Helper task',
                  },
                },
              ],
            },
          ],
          { thereafter: { text: 'noted' } },
        );

        const helper = model.script({ task: 'Helper task' }, [], {
          thereafter: { text: 'helper report' },
        });

        const harness = await createAgentsHarness({
          model,
          library,
          access: {},
          root: testRecord('chat', { model: MODEL_A, tools: ['start_agent'] }),
        });

        try {
          const { agentId: rootId } = await harness.sessions.start({
            ownerId,
            prompt: 'Start the helper',
            description: 'chat on A',
          });

          const { childId, startCallId } = await firstChildOf(harness, rootId);
          await waitForTaskStatus(harness, childId, ownerId, 'completed');

          const stored: Stored = {
            name: 'helper',
            subagent: null,
            model: MODEL_A,
            agentVersionId: await activeVersionOf(library, ownerId, helperId),
            parentId: rootId,
            startCallId,
          };

          expect(await storedOf(harness.db, childId)).toEqual(stored);
          expect(helper.calls[0]?.model).toBe(MODEL_A);

          // Row "restart": the new conversation keeps the parent and the starting call of the one it replaces
          const { agentId: restartedId } = await harness.sessions.restart({
            agentId: childId,
            ownerId,
          });

          expect(await storedOf(harness.db, restartedId)).toEqual(stored);
        } finally {
          await harness.close();
        }
      }

      // Rows "root", "team member" and "task outside the team": a chat without a model of its own starts a deep agent on model B
      {
        const library = createLibraryDouble();

        const deepAgentId = library.add(
          testDeepAgent('incident team', {
            prompt: 'You run the incident team.',
            servers: [],
            model: MODEL_B,
            maxTurns: 10,
            subagents: [
              testSubagent('scout', { model: null }),
              testSubagent('writer', { model: MODEL_C }),
            ],
            finalSubagent: null,
            listDelegation: false,
            selfLearning: false,
            scripts: [],
          }),
        );

        const model = createScriptedModel();

        model.script(
          { task: 'Start the team' },
          [
            {
              calls: [
                {
                  tool: START_TEST_DEEP_AGENT,
                  args: {
                    deepAgent: deepAgentId,
                    prompt: 'Run the team',
                    description: 'incident team',
                  },
                },
              ],
            },
          ],
          { thereafter: { text: 'noted' } },
        );

        model.script(
          { task: 'Run the team' },
          [
            {
              calls: [
                taskCall({ subagentType: 'scout', description: 'Scout task' }),
                taskCall({
                  subagentType: 'writer',
                  description: 'Writer task',
                }),
                taskCall({
                  subagentType: 'outsider',
                  description: 'Outsider task',
                }),
              ],
            },
          ],
          { thereafter: { text: 'team done' } },
        );

        const scout = model.script({ task: 'Scout task' }, [
          { text: 'scout report' },
        ]);

        const writer = model.script({ task: 'Writer task' }, [
          { text: 'writer report' },
        ]);

        const outsider = model.script({ task: 'Outsider task' }, [
          { text: 'outsider report' },
        ]);

        const harness = await createAgentsHarness({
          model,
          library,
          access: {},
          root: testRecord('chat', { model: null }),
          deepAgentStarter: true,
        });

        try {
          const { agentId: rootId } = await harness.sessions.start({
            ownerId,
            prompt: 'Start the team',
            description: 'chat on the system model',
          });

          const { childId: deepId, startCallId } = await firstChildOf(
            harness,
            rootId,
          );

          await waitForTaskStatus(harness, deepId, ownerId, 'completed');

          const deepVersion = await activeVersionOf(
            library,
            ownerId,
            deepAgentId,
          );

          // Then (root): the conversation stands on the active version of `chat` and the system model, without a parent or a starting call
          const chat = await library.resolveBuiltin('chat');

          expect(await storedOf(harness.db, rootId)).toMatchObject({
            model: TEST_MODEL_DEFAULT,
            agentVersionId: chat.versionId,
            parentId: null,
            startCallId: null,
          });

          // Then (deep agent): its own model B
          expect(await storedOf(harness.db, deepId)).toEqual({
            name: 'incident team',
            subagent: null,
            model: MODEL_B,
            agentVersionId: deepVersion,
            parentId: rootId,
            startCallId,
          });

          // Then (team): the member without a model takes B, the member with C keeps C, the name outside the team is general-purpose
          // under that name; every one stands on the deep agent's version under its `task` call and makes its first call on its stored model
          const children = await childrenOf(harness.db, deepId);

          const taskCallIds = (await toolCallRowsOf(harness.db, deepId))
            .filter((call) => call.tool === 'task')
            .map((call) => call.callId);

          expect(taskCallIds).toHaveLength(3);

          const named = (name: string) =>
            children.find((child) => child.name === name);

          expect([named('scout'), named('writer'), named('outsider')]).toEqual([
            {
              name: 'scout',
              subagent: 'scout',
              model: MODEL_B,
              agentVersionId: deepVersion,
              parentId: deepId,
              startCallId: taskCallIds[0],
            },
            {
              name: 'writer',
              subagent: 'writer',
              model: MODEL_C,
              agentVersionId: deepVersion,
              parentId: deepId,
              startCallId: taskCallIds[1],
            },
            {
              name: 'outsider',
              subagent: 'general-purpose',
              model: MODEL_B,
              agentVersionId: deepVersion,
              parentId: deepId,
              startCallId: taskCallIds[2],
            },
          ]);

          expect(
            [scout, writer, outsider].map((script) => script.calls[0]?.model),
          ).toEqual([MODEL_B, MODEL_C, MODEL_B]);
        } finally {
          await harness.close();
        }
      }
    },
    TEST_TIMEOUT_MS,
  );
});
