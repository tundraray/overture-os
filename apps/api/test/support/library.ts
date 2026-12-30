import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';
import { z } from 'zod';

import {
  CHAT_BUILTIN_KEY,
  CopyResultSchema,
  pinnedRecordIds,
  PluginEnabledSchema,
  RecordDetailSchema,
  RecordSummarySchema,
  type AgentBodyContent,
  type CreateRecordBody,
  type DeepAgentBodyContent,
  type RecordDetail,
  type RecordSummary,
  type Subagent,
  type ThreadSummary,
  type UpdateRecordBody,
} from '@overture-os/contracts';
import type { DatabaseConnection } from '@overture-os/db';

import {
  allowRole,
  catalogueModelIds,
  HAIKU_TEST_PRICES,
  runModel,
  useRunModels,
} from './access';
import { chatApi, expectBody, type ChatApi } from './api';
import { apiRequest, createUser, type Session } from './session';

/**
 * The library of the tests (custom-agents/design-library.md, Contract Definitions): record bodies, the
 * user's and the panel's calls with their bodies parsed by `@overture-os/contracts`, the walk over every
 * route with a record number, and the audit trail of one record. Record names carry a random suffix, so a
 * suite never collides with the developer's own records.
 */

type TestApp = INestApplication<App>;

/** A record name no other record has: `<base> <8 hex>`. */
export function recordName(base: string): string {
  return `${base} ${randomUUID().slice(0, 8)}`;
}

/** The body of an agent record: no servers, agents or tools unless given. */
export function agentBody(
  name: string,
  content: Partial<AgentBodyContent> & Pick<AgentBodyContent, 'model'>,
): Extract<CreateRecordBody, { kind: 'agent' }> {
  return {
    kind: 'agent',
    name,
    description: `Description: ${name}`,
    content: {
      prompt: `Prompt of the agent ${name}`,
      servers: [],
      maxTurns: 20,
      agents: [],
      tools: [],
      skills: [],
      ...content,
    },
  };
}

/**
 * The body of a deep agent record on `model`, without servers of its own: one subagent "Analyst" unless
 * `subagents` are given, each subagent's fields over the defaults.
 */
export function deepAgentBody(
  name: string,
  model: string,
  subagents: readonly Partial<Subagent>[] = [{}],
): Extract<CreateRecordBody, { kind: 'deep_agent' }> {
  const content: DeepAgentBodyContent = {
    prompt: `Prompt of the deep agent ${name}`,
    servers: [],
    model,
    maxTurns: 20,
    subagents: subagents.map((fields, index) => ({
      name: index === 0 ? 'Analyst' : `Analyst ${index + 1}`,
      description: 'Examines the question and writes a report',
      prompt: `Prompt of the subagent ${name}`,
      servers: [],
      model,
      maxTurns: 20,
      maxRuns: 3,
      ...fields,
    })),
    finalSubagent: null,
    listDelegation: true,
    selfLearning: false,
    scripts: [],
    procedures: [],
    skills: [],
  };
  return {
    kind: 'deep_agent',
    name,
    description: `Description: ${name}`,
    content,
  };
}

/** `POST /api/library`, 201: a personal record of `session`. */
export function createRecord(
  app: TestApp,
  session: Session,
  body: CreateRecordBody,
): Promise<RecordDetail> {
  return expectBody(
    apiRequest(app, session, 'post', '/library', body),
    201,
    RecordDetailSchema,
  );
}

/** `GET /api/library/:id`, 200. */
export function getRecord(
  app: TestApp,
  session: Session,
  id: string,
): Promise<RecordDetail> {
  return expectBody(
    apiRequest(app, session, 'get', `/library/${id}`),
    200,
    RecordDetailSchema,
  );
}

/** `PUT /api/library/:id`, 200. */
export function putRecord(
  app: TestApp,
  session: Session,
  id: string,
  body: UpdateRecordBody,
): Promise<RecordDetail> {
  return expectBody(
    apiRequest(app, session, 'put', `/library/${id}`, body),
    200,
    RecordDetailSchema,
  );
}

/** `GET /api/library`, 200: the records `session` sees. */
export function listLibrary(
  app: TestApp,
  session: Session,
): Promise<RecordSummary[]> {
  return expectBody(
    apiRequest(app, session, 'get', '/library'),
    200,
    z.array(RecordSummarySchema),
  );
}

/**
 * `PATCH /api/admin/roles/:id`, 200: the role's rights to train and to lead plugins (plugins KD-7). Rights are
 * read from the role on every request, so a signed-in member has them at once.
 */
export async function setRoleRights(
  app: TestApp,
  admin: Session,
  roleId: string,
  rights: {
    readonly trainOwn?: boolean;
    readonly trainAny?: boolean;
    readonly managePlugins?: boolean;
  },
): Promise<void> {
  const response = await apiRequest(
    app,
    admin,
    'patch',
    `/admin/roles/${roleId}`,
    rights,
  );
  if (response.status !== 200)
    throw new Error(
      `PATCH /admin/roles/${roleId} answered ${response.status}: ${JSON.stringify(response.body)}`,
    );
}

/** `POST /api/library` with a plugin's body, 201: an empty plugin of `lead` (an administrator or one with the right). */
export function createPlugin(
  app: TestApp,
  lead: Session,
  name: string,
): Promise<RecordDetail> {
  return expectBody(
    apiRequest(app, lead, 'post', '/library', {
      kind: 'plugin',
      name,
      description: `Plugin ${name}`,
    }),
    201,
    RecordDetailSchema,
  );
}

/** `POST /api/library/:id/copy` with `pluginId`, 201: the lead's personal record copied into his plugin, under its name. */
export async function copyIntoPlugin(
  app: TestApp,
  lead: Session,
  recordId: string,
  pluginId: string,
): Promise<RecordDetail> {
  const { record } = await expectBody(
    apiRequest(app, lead, 'post', `/library/${recordId}/copy`, {
      language: 'en',
      pluginId,
    }),
    201,
    CopyResultSchema,
  );
  return record;
}

/**
 * `PUT /api/library/:id` with the plugin's body, 200: a release from the version the lead read last (`GET` first), the
 * server building its records from the plugin's records in their active versions.
 */
export async function releasePlugin(
  app: TestApp,
  lead: Session,
  pluginId: string,
  servers: readonly string[] = [],
): Promise<RecordDetail> {
  const plugin = await getRecord(app, lead, pluginId);
  return expectBody(
    apiRequest(app, lead, 'put', `/library/${pluginId}`, {
      kind: 'plugin',
      name: plugin.name,
      description: plugin.description,
      version: plugin.version,
      content: { servers },
    }),
    200,
    RecordDetailSchema,
  );
}

/** `PUT /api/library/:id/audience`, 200: the plugin's holders. Roles and "everyone" only from an administrator. */
export function setPluginAudience(
  app: TestApp,
  actor: Session,
  pluginId: string,
  audience: {
    readonly everyone?: boolean;
    readonly roleIds?: readonly string[];
    readonly userIds?: readonly string[];
  },
): Promise<RecordDetail> {
  return expectBody(
    apiRequest(app, actor, 'put', `/library/${pluginId}/audience`, {
      everyone: audience.everyone ?? false,
      roleIds: audience.roleIds ?? [],
      userIds: audience.userIds ?? [],
    }),
    200,
    RecordDetailSchema,
  );
}

/** `PUT /api/library/:id/enabled`, 200: the viewer turns the plugin on or off for himself. */
export async function setPluginEnabled(
  app: TestApp,
  viewer: Session,
  pluginId: string,
  enabled = true,
): Promise<void> {
  await expectBody(
    apiRequest(app, viewer, 'put', `/library/${pluginId}/enabled`, {
      enabled,
    }),
    200,
    PluginEnabledSchema,
  );
}

/** A plugin given to colleagues by {@link shareThroughPlugin}. */
export interface SharedPlugin {
  readonly plugin: RecordDetail;
  /** The plugin's copies of the records, in the order given; a colleague runs them as `<plugin>:<name>`. */
  readonly records: readonly RecordDetail[];
}

/**
 * What took the place of sharing a record (plugins KD-1, KD-6): `lead` (an administrator or a member of a role
 * with `managePlugins`) makes a plugin, copies his personal records into it and releases it; `sharer` (the lead, or
 * an administrator for roles and "everyone") gives it to the holders, and each of `enabledBy` turns it on. The colleagues
 * then have the copies in their list, in the released version.
 */
export async function shareThroughPlugin(
  app: TestApp,
  lead: Session,
  recordIds: readonly string[],
  give: {
    readonly sharer?: Session;
    readonly everyone?: boolean;
    readonly roleIds?: readonly string[];
    readonly userIds?: readonly string[];
    readonly enabledBy: readonly Session[];
  },
): Promise<SharedPlugin> {
  const created = await createPlugin(app, lead, pluginName('plugin'));
  const records: RecordDetail[] = [];
  for (const recordId of recordIds)
    records.push(await copyIntoPlugin(app, lead, recordId, created.id));
  await releasePlugin(app, lead, created.id);
  await setPluginAudience(app, give.sharer ?? lead, created.id, give);
  for (const viewer of give.enabledBy)
    await setPluginEnabled(app, viewer, created.id);
  return { plugin: await getRecord(app, lead, created.id), records };
}

/**
 * The name a model calls the record by: `<plugin>:<name>` for a plugin's record (plugins KD-3), else its own. Takes
 * the record as its lead reads it (e.g. {@link SharedPlugin.records}); anyone else already reads the joined name.
 */
export function listedNameOf(record: {
  readonly name: string;
  readonly plugin: { readonly name: string } | null;
}): string {
  return record.plugin === null
    ? record.name
    : `${record.plugin.name}:${record.name}`;
}

/** A plugin name no other plugin has: `<base>-<8 hex>` (a plugin name prefixes its records', so no space). */
export function pluginName(base: string): string {
  return `${base}-${randomUUID().slice(0, 8)}`;
}

/** An agent of the built-in rows migration: its constant id, its key and its name. */
export interface BuiltinRecord {
  readonly id: string;
  /** `null` — an ordinary system agent (`deep-research`, data-model design-agents.md KD-4). */
  readonly builtinKey: string | null;
  readonly name: string;
}

/**
 * The agents of the built-in rows migration (`packages/db/src/migrations/0001_builtin_rows.sql`, data-model
 * design-agents.md KD-4): the three default agents every user sees and `deep-research`, shown to everyone.
 */
export const BUILTIN = {
  chat: {
    id: '6a74a70b-e4b9-4b01-9750-20fa789b3b6c',
    builtinKey: CHAT_BUILTIN_KEY,
    name: 'Main chat',
  },
  generalPurpose: {
    id: 'd8992d6d-6ff0-4dc6-9b33-df4f88f00b7d',
    builtinKey: 'agent',
    name: 'general-purpose',
  },
  deepAgent: {
    id: 'b7bfc31a-4fc4-4a8c-a968-05273c54de7c',
    builtinKey: 'deep_agent',
    name: 'Deep agent',
  },
  deepResearch: {
    id: 'fb06f3c1-a1be-4167-9896-f0d0fba21a89',
    builtinKey: null,
    name: 'Deep research',
  },
} as const satisfies Record<string, BuiltinRecord>;

/** `GET /api/admin/library/:id`, 200. */
function panelRecord(
  app: TestApp,
  admin: Session,
  id: string,
): Promise<RecordDetail> {
  return expectBody(
    apiRequest(app, admin, 'get', `/admin/library/${id}`),
    200,
    RecordDetailSchema,
  );
}

/**
 * The models of a record by part: the agent's, or the deep agent's followed by each subagent's; `null` — the
 * default chat model.
 */
function modelsOf(record: RecordDetail): (string | null)[] {
  if (
    record.kind === 'skill' ||
    record.kind === 'plugin' ||
    record.kind === 'app'
  )
    return [];
  return record.kind === 'agent'
    ? [record.content.model]
    : [
        record.content.model,
        ...record.content.subagents.map((subagent) => subagent.model),
      ];
}

/** The update body of `record` at its version, each part's model replaced by `modelOf(part)`. */
function withModels(
  record: RecordDetail,
  modelOf: (part: number) => string | null,
): UpdateRecordBody {
  const fields = {
    name: record.name,
    description: record.description,
    version: record.version,
  };
  if (
    record.kind === 'skill' ||
    record.kind === 'plugin' ||
    record.kind === 'app'
  )
    throw new Error(
      `Record ${record.id} is a ${record.kind}, which has no model`,
    );
  if (record.kind === 'agent') {
    return {
      ...fields,
      kind: 'agent',
      content: {
        ...record.content,
        model: modelOf(0),
        skills: pinnedRecordIds(record.content.skills),
      },
    };
  }
  return {
    ...fields,
    kind: 'deep_agent',
    content: {
      ...record.content,
      model: modelOf(0),
      skills: pinnedRecordIds(record.content.skills),
      subagents: record.content.subagents.map((subagent, index) => ({
        ...subagent,
        model: modelOf(index + 1),
      })),
    },
  };
}

/** `PUT /api/admin/library/:id`, 200. */
function putSystemRecord(
  app: TestApp,
  admin: Session,
  id: string,
  body: UpdateRecordBody,
): Promise<RecordDetail> {
  return expectBody(
    apiRequest(app, admin, 'put', `/admin/library/${id}`, body),
    200,
    RecordDetailSchema,
  );
}

/**
 * Puts the run's `model` into every part of the agents of the built-in rows migration through the panel
 * routes: `chat`, `general-purpose`, the default deep agent and `deep-research`, each deep agent with every
 * subagent. A part whose model is `null` runs on the default chat model, but the developer may have given a part
 * a model of his own (the migration gives the `deep-research` deep agent one), and a suite's users are allowed only the run's models, so without it a start
 * may be START_REFUSED. Call it after `useRunModels`; the returned restore gives each part back the model it had
 * (`null` included) and runs before the run's rows are removed. A part whose former model is no longer in the
 * catalogue cannot get it back through the panel and gets `null` (the default chat model).
 */
export async function pointBuiltinsAt(
  app: TestApp,
  admin: Session,
  model: string,
): Promise<() => Promise<void>> {
  const before: RecordDetail[] = [];
  for (const { id } of Object.values(BUILTIN)) {
    const record = await panelRecord(app, admin, id);
    before.push(record);
    await putSystemRecord(
      app,
      admin,
      id,
      withModels(record, () => model),
    );
  }
  return async () => {
    const catalogue = await catalogueModelIds(app, admin);
    for (const previous of before) {
      const previousModels = modelsOf(previous);
      const current = await panelRecord(app, admin, previous.id);
      await putSystemRecord(
        app,
        admin,
        previous.id,
        withModels(current, (part) => {
          const former = previousModels[part] ?? null;
          return former !== null && catalogue.has(former) ? former : null;
        }),
      );
    }
  };
}

/** What a suite that only needs conversations to exist gets from {@link conversationsSetup}. */
export interface ConversationsSetup {
  /** The run's default chat model: pass it to `removeRunRows`. */
  readonly model: string;
  /** The run's role, allowed the model: pass it to `removeRunRows`. */
  readonly roleId: string;
  /** The API as a new user who may start a conversation. */
  newUser(): Promise<ChatApi>;
  /** Gives the platform back its default models and the built-in records theirs; run before `removeRunRows`. */
  restore(): Promise<void>;
}

/**
 * The least a first message needs to start its root (a conversation exists only from its first message): the
 * run's default chat model, the built-in records on it and a role allowed the model.
 */
export async function conversationsSetup(
  app: TestApp,
  admin: Session,
): Promise<ConversationsSetup> {
  const model = runModel('claude-haiku-5-5');
  const restoreModels = await useRunModels(app, admin, {
    chat: { id: model, ...HAIKU_TEST_PRICES },
  });
  const restoreBuiltins = await pointBuiltinsAt(app, admin, model);
  const role = await allowRole(app, admin, {
    name: 'conversations',
    models: [model],
    servers: [],
  });
  return {
    model,
    roleId: role.id,
    newUser: async () => {
      const session = await createUser(app, admin);
      await role.add(session);
      return chatApi(app, session);
    },
    restore: async () => {
      await restoreBuiltins();
      await restoreModels();
    },
  };
}

/**
 * A conversation of the user: the id `POST /threads` hands out and its first message, which creates it.
 * Returns it as `GET /threads/:id` reads it.
 */
export async function startConversation(api: ChatApi): Promise<ThreadSummary> {
  const { id } = await api.createThread();
  await api.send(id, 'The first message of the conversation');
  return api.getThread(id);
}

/** One audit event of a library record as the assertions read it. */
export interface LibraryAuditEvent {
  readonly kind: string;
  readonly actor: string;
  readonly objectId: string;
  readonly before: Record<string, unknown> | null;
  readonly after: Record<string, unknown> | null;
  readonly outcome: string;
}

/**
 * The `app.audit_events` rows of the object type `library_record` about `recordId`, in the order written
 * (a copy's event is about the copy; the original is its `copiedFrom`).
 */
export async function auditOfRecord(
  pool: DatabaseConnection['pool'],
  recordId: string,
): Promise<LibraryAuditEvent[]> {
  const { rows } = await pool.query<LibraryAuditEvent>(
    `SELECT kind, actor, object_id AS "objectId", before, after, outcome FROM app.audit_events
      WHERE object_type = 'library_record' AND object_id = $1 ORDER BY at, id`,
    [recordId],
  );
  return rows;
}
