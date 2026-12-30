import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  DesktopAuthorizationSchema,
  type DesktopAuthorizeBody,
  type DesktopCommand,
  type DesktopCommandResult,
  DesktopCommandSchema,
  type DesktopExchangeBody,
  DesktopExchangeBodySchema,
  type ProjectFolderAction,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';
import type { Response } from 'supertest';
import type { App } from 'supertest/types.js';
import { type ChatApi, chatApi, expectBody } from './api';
import { apiRequest, type Session, sessionCookieOf } from './session';
import { openEvents } from './sseClient';

/** The desktop app of a user as the server meets it: its sign-in and the stream it takes commands from. */

const VERIFIER = 'v'.repeat(43);

/** What the desktop app asks the web to confirm for the user `confirmedUserId`. */
export const desktopLogin = (
  confirmedUserId: string,
): DesktopAuthorizeBody => ({
  confirmedUserId,
  port: 49152,
  state: 's'.repeat(43),
  challenge: createHash('sha256').update(VERIFIER).digest('base64url'),
});

/** The user confirms the sign-in in the web; returns what the app exchanges for its session. */
export async function issueDesktopProof(
  app: INestApplication<App>,
  web: Session,
  installationId: string,
): Promise<DesktopExchangeBody> {
  const login = desktopLogin(web.id);
  const { callbackUrl } = await expectBody(
    apiRequest(app, web, 'post', '/auth/desktop/authorize', login),
    200,
    DesktopAuthorizationSchema,
  );
  const callback = new URL(callbackUrl);
  if (callback.searchParams.get('state') !== login.state)
    throw new Error('The callback lost the state of the sign-in');
  return DesktopExchangeBodySchema.parse({
    code: callback.searchParams.get('code'),
    redirectUri: callback.origin + callback.pathname,
    verifier: VERIFIER,
    installationId,
  });
}

/** A session of one installation of the desktop app. */
export interface DesktopSession extends Session {
  readonly installationId: string;
}

/** Signs the user of the web session in on a new installation. */
export async function signInDesktop(
  app: INestApplication<App>,
  web: Session,
): Promise<DesktopSession> {
  const installationId = randomUUID();
  const opened = await apiRequest(
    app,
    null,
    'post',
    '/auth/desktop/exchange',
    await issueDesktopProof(app, web, installationId),
  );
  if (opened.status !== 204)
    throw new Error(`The desktop sign-in answered ${opened.status}`);
  return {
    id: web.id,
    cookie: sessionCookieOf(opened.headers['set-cookie']),
    installationId,
  };
}

type ActionCommand = Extract<DesktopCommand, { kind: 'action' }>;

/** A desktop app whose folder is ready: it says every action runs, and the test answers the actions themselves. */
export interface FakeDesktop {
  readonly session: DesktopSession;
  /** The API as the window of the app calls it. */
  readonly api: ChatApi;
  /** The actions the server sent, in order. */
  readonly actions: readonly ActionCommand[];
  /** Waits for the first command of the action. */
  received(action: ProjectFolderAction): Promise<ActionCommand>;
  /** Waits until the server says the command is no longer needed. */
  stopped(command: ActionCommand): Promise<void>;
  answer(
    command: DesktopCommand,
    result: DesktopCommandResult,
  ): Promise<Response>;
  close(): void;
}

/** Opens the stream of commands of the installation. */
export async function openDesktop(
  app: INestApplication<App>,
  session: DesktopSession,
): Promise<FakeDesktop> {
  const api = chatApi(app, session);
  const actions: ActionCommand[] = [];
  const answer: FakeDesktop['answer'] = async ({ commandId }, result) =>
    api.raw('post', `/desktop/commands/${commandId}/result`, result);

  const stream = await openEvents(
    app,
    session,
    '/api/desktop/commands',
    ({ type, data }) => {
      if (type !== 'command') return;
      const command = DesktopCommandSchema.parse(data);
      if (command.kind === 'action') actions.push(command);
      if (command.kind === 'availability')
        void answer(command, {
          outcome: 'success',
          value: Object.fromEntries(
            command.body.actions.map((name) => [name, { available: true }]),
          ),
        });
    },
  );
  await stream.next('ready');

  return {
    session,
    api,
    actions,
    async received(action) {
      const command = await waitFor(
        () => actions.find(({ body }) => body.action === action),
        (found) => found !== undefined,
        `the command ${action} on the computer`,
      );
      if (command === undefined) throw new Error(`No command ${action}`);
      return command;
    },
    stopped: ({ commandId }) =>
      stream.until(
        (events) =>
          events.some(
            ({ type, data }) =>
              type === 'stop' &&
              (data as { commandId: string }).commandId === commandId,
          ),
        `the stop of the command ${commandId}`,
      ),
    answer,
    close: () => stream.close(),
  };
}
