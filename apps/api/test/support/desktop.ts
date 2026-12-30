import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  type CliAnswer,
  type CliRequest,
  type CliTurn,
  type CliTurnEvents,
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
import { openEvents, type SseStream } from './sseClient';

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

/** A turn of a CLI as the app names it to the server. */
type TurnRef = Pick<CliTurn, 'turnId' | 'conversationId'>;
/** What the program did since the last report, and everything it waits for now. */
type TurnReport = Pick<CliTurnEvents, 'events' | 'requests'>;

/**
 * A desktop app whose folder is ready: it says every action runs, and the test answers the actions themselves. The test
 * plays the CLIs too: it reports what a program did. As the real app, this one names the open requests again to every
 * step that attaches, drops a request that got its answer and says `ended` once the server has the end of a turn.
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
  /** The commands about CLI turns, in order: those that start one and those that attach to it. */
  readonly turns: readonly CliTurn[];
  /** The answers the CLIs got to their requests, in order. */
  readonly answers: readonly CliAnswer[];
  /** Waits for the next command about a turn, or the next that matches; the ones before it are passed over. */
  nextTurn(matches?: (turn: CliTurn) => boolean): Promise<CliTurn>;
  /** Sends the events until a step takes them or the server refuses them for good. */
  report(turn: TurnRef, report: TurnReport): Promise<Response>;
  /** The program waits for nothing any more; the server learns it when a step attaches. */
  giveUp(turn: TurnRef): void;
  close(): void;
  /** Opens the stream again after `close`; the app and its programs lived on. */
  reopen(): Promise<void>;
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

  const turns: CliTurn[] = [];
  const answers: CliAnswer[] = [];
  /** What the program of each reported turn waits for; `ended` — the server has its end. */
  const programs = new Map<
    string,
    { requests: readonly CliRequest[]; ended: boolean }
  >();
  let turnsRead = 0;
  let posts: Promise<unknown> = Promise.resolve();

  /** One report after another, so an older list of requests never replaces a newer one. */
  const post = (
    { turnId, conversationId }: TurnRef,
    events: TurnReport['events'],
  ): Promise<Response> => {
    const sent = posts.then(() =>
      api.raw('post', `/desktop/turns/${turnId}/events`, {
        conversationId,
        events,
        requests: programs.get(turnId)?.requests ?? [],
      }),
    );
    posts = sent.catch(() => undefined);
    return sent;
  };

  const sayEnded = (command: DesktopCommand) =>
    answer(command, { outcome: 'success', value: { status: 'ended' } });
  /** The last command of each turn. */
  const attached = new Map<string, DesktopCommand>();

  async function attach(command: DesktopCommand, turn: CliTurn) {
    turns.push(turn);
    attached.set(turn.turnId, command);
    const program = programs.get(turn.turnId);
    if (program === undefined) return;
    if (program.ended) await sayEnded(command);
    // The next step gets what this one did not; the server may be going down.
    else await post(turn, []).catch(() => undefined);
  }

  function take(command: DesktopCommand): void {
    switch (command.kind) {
      case 'action':
        actions.push(command);
        return;
      case 'availability':
        void answer(command, {
          outcome: 'success',
          value: Object.fromEntries(
            command.body.actions.map((name) => [name, { available: true }]),
          ),
        });
        return;
      case 'cli_turn':
        void attach(command, command.body);
        return;
      case 'cli_answer': {
        const { turnId, requestId } = command.body;
        const program = programs.get(turnId);
        if (program !== undefined)
          program.requests = program.requests.filter(
            (request) => request.requestId !== requestId,
          );
        answers.push(command.body);
        void answer(command, { outcome: 'success', value: 'accepted' });
      }
    }
  }

  async function open(): Promise<SseStream> {
    const opened = await openEvents(
      app,
      session,
      '/api/desktop/commands',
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
    turns,
    answers,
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
    async nextTurn(matches = () => true) {
      const turn = await waitFor(
        () => {
          while (turnsRead < turns.length) {
            const next = turns[turnsRead];
            turnsRead += 1;
            if (next !== undefined && matches(next)) return next;
          }
          return undefined;
        },
        (found) => found !== undefined,
        'the next command about a turn',
      );
      if (turn === undefined) throw new Error('No command about a turn');
      return turn;
    },
    async report(turn, { events, requests }) {
      const program = { requests, ended: false };
      programs.set(turn.turnId, program);
      const taken = await waitFor(
        () => post(turn, events),
        ({ status }) => status !== 409,
        'a step that takes the events',
      );
      if (taken.status === 200 && events.at(-1)?.kind === 'end') {
        program.ended = true;
        const command = attached.get(turn.turnId);
        if (command !== undefined) await sayEnded(command);
      }
      return taken;
    },
    giveUp({ turnId }) {
      programs.set(turnId, { requests: [], ended: false });
    },
    close: () => stream.close(),
    async reopen() {
      stream = await open();
    },
  };
}
