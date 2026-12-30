import {
  type AppContent,
  AppContentSchema,
  PluginContentSchema,
  PluginKeySchema,
  SkillContentSchema,
} from '@overture-os/contracts';
import { eq, sql } from 'drizzle-orm';

import type { Database } from './database';
import { agents, agentVersions } from './schema';

/** The plugin the migrations ship under the key `project_folder`. */
const SHIPPED_PLUGIN_ID = 'ba36af45-0c0f-4d6d-86bb-e4b472ad8db6';

/** The ids of the inserted test plugin and of its records. */
export interface TestPlugin {
  readonly pluginId: string;
  readonly appId: string;
  readonly skillId: string;
}

const PLUGIN_KEY = PluginKeySchema.enum.project_folder;

/** One app with a reading and a changing server action, a local action and a tab that reads and writes. */
const APP_CONTENT: AppContent = {
  program: [
    'root = App("Project folder", [notes, form])',
    '$text = ""',
    'rows = Query("list_notes", {}, [])',
    'notes = RecordList("notes", rows, ["text"])',
    'add = Mutation("add_note", {text: $text})',
    'form = Form([TextField("Note", $text)], Button("Add", Action([@Run(add), @Run(rows)])))',
  ].join('\n'),
  functions: [
    {
      name: 'list_notes',
      description: 'Returns the notes of the folder; takes nothing',
      code: "return await callTool('store_list', { collection: 'notes' });",
    },
    {
      name: 'add_note',
      description: 'Adds a note with the given text and returns it',
      code: "return await callTool('store_create', { collection: 'notes', data: { text: input.text } });",
    },
  ],
  actions: [
    {
      name: 'list_notes',
      title: 'List notes',
      description: 'Reads the notes of the project folder.',
      inputs: [],
      changes: false,
      executor: 'server',
    },
    {
      name: 'add_note',
      title: 'Add note',
      description: 'Adds a note to the project folder.',
      inputs: [
        { name: 'text', description: 'The text of the note', type: 'string' },
      ],
      changes: true,
      executor: 'server',
    },
    {
      name: 'open_folder',
      title: 'Open folder',
      description: "Opens the project folder on the user's computer.",
      inputs: [],
      changes: false,
      executor: 'local',
      requires: [],
      timeoutSeconds: 30,
    },
  ],
};

/**
 * Puts a test plugin in the place of the one the migrations ship under the key `project_folder`: without an owner, its
 * app and its skill in version 1, both in the active release. The shipped one is marked deleted without its key until
 * `removeTestPlugin`. A database holds one plugin of the key, so a second insert fails.
 */
export function insertTestPlugin(db: Database): Promise<TestPlugin> {
  return db.transaction(async (tx) => {
    const insert = async (
      record: Pick<
        typeof agents.$inferInsert,
        'kind' | 'name' | 'description' | 'builtinKey' | 'pluginId'
      >,
    ): Promise<string> => {
      const [row] = await tx
        .insert(agents)
        .values({ ...record, offerInChat: true })
        .returning({ id: agents.id });
      return row.id;
    };
    const activate = async (
      agentId: string,
      content: unknown,
    ): Promise<string> => {
      const [version] = await tx
        .insert(agentVersions)
        .values({ agentId, number: 1, content })
        .returning({ id: agentVersions.id });
      await tx
        .update(agents)
        .set({ activeVersionId: version.id })
        .where(eq(agents.id, agentId));
      return version.id;
    };

    await tx
      .update(agents)
      .set({ builtinKey: null, deletedAt: sql`now()` })
      .where(eq(agents.id, SHIPPED_PLUGIN_ID));
    const pluginId = await insert({
      kind: 'plugin',
      name: 'Project folder',
      description: 'Notes and files of the project folder',
      builtinKey: PLUGIN_KEY,
    });
    const appId = await insert({
      kind: 'app',
      name: 'Project folder',
      description: 'The notes of the project folder',
      pluginId,
    });
    const skillId = await insert({
      kind: 'skill',
      name: 'folder-notes',
      description: 'How to keep the notes of the project folder',
      pluginId,
    });
    const appVersionId = await activate(
      appId,
      AppContentSchema.parse(APP_CONTENT),
    );
    const skillVersionId = await activate(
      skillId,
      SkillContentSchema.parse({
        text: 'Read the notes of the project folder before you add a new one.',
      }),
    );
    await activate(
      pluginId,
      PluginContentSchema.parse({
        records: [
          { recordId: appId, versionId: appVersionId },
          { recordId: skillId, versionId: skillVersionId },
        ],
        servers: [],
      }),
    );
    return { pluginId, appId, skillId };
  });
}

/**
 * Deletes the test plugin with its records, their versions, its enablements and the app's store, and puts the shipped
 * plugin back.
 */
export function removeTestPlugin(
  db: Database,
  { pluginId }: Pick<TestPlugin, 'pluginId'>,
): Promise<void> {
  return db.transaction(async (tx) => {
    await tx.delete(agents).where(eq(agents.id, pluginId));
    await tx
      .update(agents)
      .set({ builtinKey: PLUGIN_KEY, deletedAt: null })
      .where(eq(agents.id, SHIPPED_PLUGIN_ID));
  });
}
