import { randomUUID } from 'node:crypto';
import type { ScriptedToolCall } from '@overture-os/agents/testing';
import {
  type Confirmation,
  PluginKeySchema,
  pluginActionToolName,
  type ProjectFolderAction,
  type ProjectFolderArgs,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';
import {
  type CancelTimer,
  type Clock,
  RuntimeWorkers,
  systemClock,
} from '@overture-os/runtime';
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import { removeRunRows } from './access';
import type { ChatApi } from './api';
import { chatReplies } from './chat-replies';
import { appOfBoot, createTestApp, type TestApp } from './createTestApp';
import { type FakeDesktop, openDesktop, signInDesktop } from './desktop';
import {
  type ConversationsSetup,
  conversationsSetup,
  setPluginEnabled,
} from './library';
import { createProject } from './projects';
import { seedSuperAdmin } from './session';

/** What the suites of the desktop app share: one app with workers, users with a computer, and a restart of the server. */

export const TEST_TIMEOUT_MS = 120_000;
/** The plugin «Project folder» the migrations ship. */
export const PROJECT_FOLDER_ID = 'ba36af45-0c0f-4d6d-86bb-e4b472ad8db6';
/** What the main chat says after the call `askFor` scripts. */
export const ANSWER = 'The work is over.';
export const NEXT_MESSAGE = 'Go on, please';
export const NEXT_ANSWER = 'Going on.';
export const PROGRAM = { command: 'node report.js' };
export const PROGRAM_DONE = {
  outcome: 'success',
  value: { exitCode: 0, output: 'done' },
} as const;

/** A call of an action of the plugin «Project folder». */
export function callOf<Action extends ProjectFolderAction>(
  action: Action,
  args: ProjectFolderArgs<Action>,
): ScriptedToolCall {
  return {
    tool: pluginActionToolName(PluginKeySchema.enum.project_folder, action),
    args,
  };
}

/**
 * Waits for the one open card of the conversation, its subagents' included, as this client reads it; `agentId` — only
 * of that agent.
 */
export async function openCard(
  api: ChatApi,
  threadId: string,
  agentId?: string,
): Promise<Confirmation> {
  const cards = await waitFor(
    async () =>
      (await api.history(threadId)).decisions.filter(
        (card) =>
          card.status === 'open' &&
          (agentId === undefined || card.agentId === agentId),
      ),
    ({ length }) => length > 0,
    'the open card of the call',
  );
  const [card, ...others] = cards;
  if (card === undefined || others.length > 0)
    throw new Error(`Expected one card, got ${cards.length}`);
  return card;
}

/** Allows the program on its card and waits until the computer has the command. */
export async function startProgram(desktop: FakeDesktop, threadId: string) {
  const card = await openCard(desktop.api, threadId);
  expect(await desktop.api.decide(card.decisionId, { approve: true })).toEqual({
    outcome: 'resolved',
  });
  return { card, command: await desktop.received('run_program') };
}

/** The system clock whose timers start only once `start` resolves: an app booted on it takes no step before. */
function clockFrom(start: Promise<void>): Clock {
  return {
    now: () => systemClock.now(),
    setTimer: (ms, callback) => {
      let cancelled = false;
      let cancel: CancelTimer | undefined;
      void start.then(() => {
        if (!cancelled) cancel = systemClock.setTimer(ms, callback);
      });
      return () => {
        cancelled = true;
        cancel?.();
      };
    },
  };
}

/** Boots the app for the suite that calls it and removes its rows after it; its users have these plugins on. */
export function desktopSuite(plugins: readonly string[]) {
  let harness: TestApp;
  let setup: ConversationsSetup | undefined;
  let replies: ReturnType<typeof chatReplies>;
  const app = appOfBoot(() => harness);
  const users: string[] = [];
  const desktops: FakeDesktop[] = [];

  const closeDesktops = () => {
    for (const desktop of desktops) desktop.close();
  };

  beforeAll(async () => {
    harness = await createTestApp({ workers: true });
    harness.model.completeText({ text: 'Conversation title' });
    replies = chatReplies(harness.model);
    replies.on(NEXT_MESSAGE, { text: NEXT_ANSWER });
    const admin = await seedSuperAdmin(app, `e2e-admin-${randomUUID()}`);
    users.push(admin.id);
    setup = await conversationsSetup(app, admin);
  }, TEST_TIMEOUT_MS);

  afterEach(() => {
    closeDesktops();
    desktops.length = 0;
  });

  afterAll(async () => {
    if (harness === undefined) return;
    try {
      try {
        await setup?.restore();
      } finally {
        await removeRunRows(harness.pool, {
          models: setup === undefined ? [] : [setup.model],
          roles: setup === undefined ? [] : [setup.roleId],
          users,
        });
      }
    } finally {
      await harness.close();
    }
  }, TEST_TIMEOUT_MS);

  async function connect(
    session: FakeDesktop['session'],
  ): Promise<FakeDesktop> {
    const desktop = await openDesktop(app, session);
    desktops.push(desktop);
    return desktop;
  }

  /** A user with the plugins on: his web client and his computer. */
  async function newUser(): Promise<{ web: ChatApi; desktop: FakeDesktop }> {
    if (setup === undefined) throw new Error('The suite is not set up');
    const web = await setup.newUser();
    users.push(web.session.id);
    for (const plugin of plugins)
      await setPluginEnabled(app, web.session, plugin);
    return {
      web,
      desktop: await connect(await signInDesktop(app, web.session)),
    };
  }

  /** A conversation of a new project started on the computer, whose first message the chat answers with the call. */
  async function askFor(
    { api }: FakeDesktop,
    call: ScriptedToolCall,
  ): Promise<string> {
    const message = `Do the work ${randomUUID()}`;
    replies.on(message, { text: ANSWER }, [{ calls: [call] }]);
    const project = await createProject(api, 'Reports');
    const { id } = await api.createThread();
    await api.send(id, message, { projectId: project.id });
    return id;
  }

  /**
   * Restarts the server: the workers stop before the streams close, so what a step waited for stays without an end.
   * `reconnect` runs before the new server takes its first step.
   */
  async function restart<T>(
    reconnect: () => Promise<T>,
    options: { readonly stepMs?: number } = {},
  ): Promise<T> {
    await app.get(RuntimeWorkers).stop();
    closeDesktops();
    await harness.close();
    let start = (): void => undefined;
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    harness = await createTestApp({
      ...options,
      workers: true,
      model: harness.model,
      clock: clockFrom(started),
    });
    const connected = await reconnect();
    start();
    return connected;
  }

  return {
    app,
    /** The app that is up now. */
    get harness(): TestApp {
      return harness;
    },
    /** The answers of the main chat. */
    get replies(): ReturnType<typeof chatReplies> {
      return replies;
    },
    connect,
    newUser,
    askFor,
    restart,
  };
}
