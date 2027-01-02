import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import type { App } from 'supertest/types.js';

import {
  CliEventsResponseSchema,
  CliEventsSchema,
  DesktopAuthorizationSchema,
  DesktopCommandSchema,
  DesktopExchangeBodySchema,
  type CliEvent,
  type CliEvents,
  type DesktopAuthorizeBody,
  type DesktopCommand,
  type DesktopCommandResult,
  type DesktopExchangeBody,
  type ProjectFolderAction,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';

import { chatApi, expectBody, type ChatApi } from './api';
import { apiRequest, sessionCookieOf, type Session } from './session';
import { openEvents, type SseStream } from './sseClient';

/** The desktop app of a user as the server meets it: its sign-in and the stream it takes commands from. */

const VERIFIER = 'v'.repeat(43);

/** What the desktop app asks the web to confirm for the user `confirmedUserId`. */
export const desktopLogin = (
  confirmedUserId: string,
): DesktopAuthorizeBody => ({
  confirmedUserId,
  port: 49_152,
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
  if (callback.searchParams.get('state') !== login.state) {
    throw new Error('The callback lost the state of the sign-in');
  }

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

  if (opened.status !== 204) {
    throw new Error(`The desktop sign-in answered ${opened.status}`);
  }

  return {
    id: web.id,
    cookie: sessionCookieOf(opened.headers['set-cookie']),
    installationId,
  };
}

type ActionCommand = Extract<DesktopCommand, { kind: 'action' }>;

type CliCommand = Extract<DesktopCommand, { kind: 'cli' }>;
/** A command with words for a CLI. */
type WordsCommand = CliCommand & {
  readonly body: Extract<CliCommand['body'], { do: 'message' }>;
};

/** What happened in a conversation with a CLI; the app numbers it and stamps its time. */
export type Happened = CliEvent extends infer Event
  ? Event extends CliEvent
    ? Omit<Event, 'number' | 'at'>
    : never
  : never;

/**
 * A desktop app whose folder is ready: it says every action runs, and the test answers the actions themselves. The test
 * plays the CLIs too: it takes the words for them and reports what happened. The app itself carries out every stop.
 */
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
  /** The words for the CLIs the server sent, in order. */
  readonly words: readonly WordsCommand[];
  /** The conversations whose turn the server asked to stop, in order. */
  readonly stops: readonly string[];
  /** Waits for the next words. */
  nextWords(): Promise<WordsCommand>;
  /**
   * Tells the server what happened in the conversation, and with `stopDone` that its stop is carried out; returns the
   * body it sent and the answer.
   */
  report(
    conversationId: string,
    happened: readonly Happened[],
    said?: Pick<CliEvents, 'stopDone'>,
  ): Promise<{ readonly body: CliEvents; readonly answer: Response }>;
  close(): void;
  /** Opens the stream again after `close`; the app and its programs lived on. */
  reopen(): Promise<void>;
  /** The app was closed with its programs and started again. */
  relaunch(): Promise<void>;
}

/** Opens the stream of commands of the installation. */
export async function openDesktop(
  app: INestApplication<App>,
  session: DesktopSession,
): Promise<FakeDesktop> {
  const api = chatApi(app, session);
  const actions: ActionCommand[] = [];
  const words: WordsCommand[] = [];
  const stops: string[] = [];
  let wordsRead = 0;
  let runId: string = randomUUID();
  /** The number of the last event of each conversation the server has accepted in this run. */
  const numbers = new Map<string, number>();

  const answer: FakeDesktop['answer'] = async ({ commandId }, result) =>
    api.raw('post', `/desktop/commands/${commandId}/result`, result);

  function take(command: DesktopCommand): void {
    if (command.kind === 'action') {
      actions.push(command);
    } else if (command.kind === 'cli') {
      if (command.body.do === 'message') {
        words.push({ ...command, body: command.body });
      } else {
        stops.push(command.body.conversationId);
        void answer(command, { outcome: 'success', value: 'stopping' });
      }
    }
  }

  async function open(): Promise<SseStream> {
    const opened = await openEvents(
      app,
      session,
      `/api/desktop/commands?runId=${runId}`,
      ({ type, data }) => {
        if (type === 'command') take(DesktopCommandSchema.parse(data));
      },
    );

    await opened.next('ready');
    return opened;
  }

  let stream = await open();

  return {
    session,
    api,
    actions,
    words,
    stops,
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
    async nextWords() {
      const command = await waitFor(
        () => words[wordsRead],
        (found) => found !== undefined,
        'the next words for a CLI',
      );

      if (command === undefined) throw new Error('No words for a CLI');

      wordsRead += 1;
      return command;
    },
    async report(conversationId, happened, said = {}) {
      const last = numbers.get(conversationId) ?? 0;

      const body = CliEventsSchema.parse({
        runId,
        events: happened.map((event, index) => ({
          ...event,
          number: last + index + 1,
          at: new Date().toISOString(),
        })),
        ...said,
      });

      const answer = await api.raw(
        'post',
        `/desktop/conversations/${conversationId}/events`,
        body,
      );

      const { data } = CliEventsResponseSchema.safeParse(answer.body);
      if (data) numbers.set(conversationId, data.accepted);

      return { body, answer };
    },
    close: () => stream.close(),
    async reopen() {
      stream = await open();
    },
    async relaunch() {
      stream.close();
      runId = randomUUID();
      numbers.clear();
      stream = await open();
    },
  };
}
