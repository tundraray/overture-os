import { randomUUID } from 'node:crypto';

import {
  platformMessages,
  type ScriptedReply,
  type ScriptedToolCall,
} from '@overture-os/agents/testing';
import {
  AgentMemoryViewSchema,
  MyMemoryViewSchema,
  type AgentMemoryView,
  type CreateRecordBody,
  type MyMemoryView,
} from '@overture-os/contracts';

import {
  allowRole,
  HAIKU_TEST_PRICES,
  removeRunRows,
  useRunModels,
  type RunRole,
} from './access';
import { chatApi, expectBody, type ChatApi } from './api';
import { createTestApp, type TestApp } from './createTestApp';
import {
  createRecord,
  deepAgentBody,
  listedNameOf,
  pointBuiltinsAt,
  recordName,
  setRoleRights,
  shareThroughPlugin,
} from './library';
import {
  briefTask,
  startDeepAgentInChat,
  untilAgentStatus,
  type ToolResult,
} from './record-tools';
import {
  apiRequest,
  createUser,
  seedSuperAdmin,
  type Session,
} from './session';

/**
 * The memory tests' world (self-learning MEM, memory-hygiene MH): the harness with workers on, its admin, the
 * role every user is in (the run's model), the role of those who lead plugins, the run's model and the rows
 * `close` removes.
 */
export interface MemoryWorld {
  readonly harness: TestApp;
  readonly admin: Session;
  readonly role: RunRole;
  /** `managePlugins` (plugins KD-7): the author of a shared agent leads the plugin it is given through. */
  readonly leads: RunRole;
  readonly model: string;
  readonly made: { readonly users: string[]; readonly roles: string[] };
  /** Restores the built-ins and the models, removes the rows, closes the harness. */
  close(): Promise<void>;
}

/** A world whose runs and built-ins answer on `model`; a failed setup closes what it opened. */
export async function openMemoryWorld(model: string): Promise<MemoryWorld> {
  const harness = await createTestApp({ workers: true });
  harness.model.completeText({ text: 'Memory' });
  const made = { users: [] as string[], roles: [] as string[] };
  const restores: (() => Promise<void>)[] = [];
  const close = async () => {
    try {
      try {
        for (const restore of restores.reverse()) await restore();
      } finally {
        await removeRunRows(harness.pool, {
          models: [model],
          roles: made.roles,
          users: made.users,
        });
      }
    } finally {
      await harness.close();
    }
  };
  try {
    const admin = await seedSuperAdmin(
      harness.app,
      `e2e-memory-admin-${randomUUID().slice(0, 8)}`,
    );
    made.users.push(admin.id);
    restores.push(
      await useRunModels(harness.app, admin, {
        chat: { id: model, ...HAIKU_TEST_PRICES },
      }),
    );
    restores.push(await pointBuiltinsAt(harness.app, admin, model));
    const role = await allowRole(harness.app, admin, {
      name: 'memory',
      models: [model],
      servers: [],
    });
    made.roles.push(role.id);
    const leads = await allowRole(harness.app, admin, {
      name: 'memory-leads',
      models: [],
      servers: [],
    });
    made.roles.push(leads.id);
    await setRoleRights(harness.app, admin, leads.id, { managePlugins: true });
    return { harness, admin, role, leads, model, made, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** A scripted call of a memory tool; `text` and `version` only when given. */
export function memoryCall(
  tool: 'remember' | 'read_memory' | 'forget',
  scope: 'agent' | 'user',
  description: string,
  extra: { readonly text?: string; readonly version?: number } = {},
): ScriptedToolCall {
  return { tool, args: { scope, description, ...extra } };
}

/** A new user in the world's role. */
export async function memoryUser(world: MemoryWorld): Promise<Session> {
  const session = await createUser(world.harness.app, world.admin);
  world.made.users.push(session.id);
  await world.role.add(session);
  return session;
}

/** A deep agent a run starts: its id and the name a model calls it by. */
export interface AgentRef {
  readonly id: string;
  readonly name: string;
}

/**
 * A self-learning deep agent of `author` given to `users` (plugins KD-1, KD-6): `author` joins the world's lead role,
 * copies his agent into a plugin of his, releases it and gives it to `users`; he and they turn it on. Returns the
 * plugin's copy — the one agent every run of the case starts, by `<plugin>:<name>`.
 */
export async function sharedAgent(
  world: MemoryWorld,
  author: Session,
  users: readonly Session[] = [],
): Promise<AgentRef> {
  const { app } = world.harness;
  await world.leads.add(author);
  const body = deepAgentBody(recordName('Memory'), world.model);
  const record = await createRecord(app, author, {
    ...body,
    content: { ...body.content, selfLearning: true },
  } satisfies CreateRecordBody);
  const { records } = await shareThroughPlugin(app, author, [record.id], {
    userIds: users.map((user) => user.id),
    enabledBy: [author, ...users],
  });
  const [copy] = records;
  if (copy === undefined) throw new Error('no copy in the plugin');
  return { id: copy.id, name: listedNameOf(copy) };
}

/** "My memory" of `session`. */
export function myMemory(
  world: MemoryWorld,
  session: Session,
): Promise<MyMemoryView> {
  return expectBody(
    apiRequest(world.harness.app, session, 'get', '/memory'),
    200,
    MyMemoryViewSchema,
  );
}

/** The agent's memory as `session` sees it on the agent's screen. */
export function agentMemory(
  world: MemoryWorld,
  session: Session,
  agentId: string,
): Promise<AgentMemoryView> {
  return expectBody(
    apiRequest(world.harness.app, session, 'get', `/library/${agentId}/memory`),
    200,
    AgentMemoryViewSchema,
  );
}

/** A run of `record` for `session` with its deep agent scripted by `answers`, until it completes. */
export async function runAgent(
  world: MemoryWorld,
  run: {
    readonly session: Session;
    readonly record: AgentRef;
    /** Unique in the file: the key of the run's scripts. */
    readonly question: string;
    readonly answers: readonly ScriptedReply[];
  },
): Promise<{
  /** What each model call of the deep agent was told last of its state: its last platform message, or its start. */
  readonly latestState: readonly string[];
  readonly results: readonly ToolResult[];
}> {
  const { harness } = world;
  const script = harness.model.script(
    { task: briefTask(run.question) },
    run.answers,
  );
  const api: ChatApi = chatApi(harness.app, run.session);
  const started = await startDeepAgentInChat(harness.model, api, {
    record: run.record,
    question: run.question,
    chatTask: `Start: ${run.question}`,
  });
  await untilAgentStatus(
    api,
    started.threadId,
    started.deepAgentId,
    'completed',
  );
  const page = await api.agentPage(started.deepAgentId);
  return {
    latestState: script.calls.map(
      (call) => platformMessages(call.messages).at(-1) ?? call.instructions,
    ),
    results: page.entries.flatMap((entry) =>
      entry.kind === 'tool_result' ? [entry.content] : [],
    ),
  };
}
