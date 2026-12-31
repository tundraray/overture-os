import type {
  OnBeforeRequestListenerDetails,
  OnBeforeSendHeadersListenerDetails,
  WebContents,
} from 'electron';
import { beforeEach, expect, it, vi } from 'vitest';

import { createLogger } from '@overture-os/common';
import { currentUser } from '@overture-os/contracts/testing';

type Prepare = (
  details: Pick<
    OnBeforeSendHeadersListenerDetails,
    'url' | 'method' | 'requestHeaders'
  >,
  next: () => void,
) => void;

type CertificateRule = (
  event: { preventDefault: () => void },
  window: null,
  site: string,
  certificates: unknown[],
  choose: (certificate?: unknown) => void,
) => void;

const system = vi.hoisted(() => ({
  opened: [] as string[],
  shown: new Set<string>(),
  answer: (_path: string): Response => new Response(null, { status: 500 }),
  /** What reached the company server. */
  received: [] as { path: string; cookie: unknown; origin: unknown }[],
  /** Requests the server no longer answers. */
  dropped: [] as string[],
  /** The command channels the app opened, by the signals that end them. */
  channels: [] as AbortSignal[],
  /** The other windows of the app. */
  windows: [] as { close: () => void }[],
  /** The operations of the bridge by name. */
  bridge: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  /** Answers a site that asks who the employee is. */
  certificateRule: undefined as CertificateRule | undefined,
  /** How long the app keeps its cookie, in seconds since 1970; undefined — until the app closes. */
  keptUntil: undefined as number | undefined,
  /** What an MCP App took from other sites. */
  external: [] as { url: string; credentials: unknown; origin: unknown }[],
}));

vi.mock('node:fs/promises', () => {
  const files = {
    mkdir: async () => undefined,
    readdir: async () => ['index.js'],
    // Nothing is saved on this computer yet.
    readFile: async () => {
      throw Object.assign(new Error('no file'), { code: 'ENOENT' });
    },
    writeFile: async () => undefined,
    rename: async () => undefined,
  };

  return { ...files, default: files };
});

// The CLIs of the developer's own computer are not started.
vi.mock('./cli/readiness', () => ({
  createReadiness: () => ({ checkAll: () => {} }),
}));

vi.mock('electron', () => ({
  app: {
    getPath: () => 'user-data',
    on: (_event: 'select-client-certificate', rule: CertificateRule) => {
      system.certificateRule = rule;
    },
  },
  BrowserWindow: {
    fromWebContents: () => null,
    getAllWindows: () => system.windows,
  },
  dialog: {},
  ipcMain: {
    handle: (
      operation: string,
      run: (event: unknown, ...args: unknown[]) => unknown,
    ) => system.bridge.set(operation, run),
  },
  nativeImage: {},
  nativeTheme: {},
  Notification: class {
    #title: string;
    constructor({ title }: { title: string }) {
      this.#title = title;
    }

    on() {}
    show() {
      system.shown.add(this.#title);
    }

    close() {
      system.shown.delete(this.#title);
    }
  },
  net: {},
  session: {
    /** The app's own session: adds its cookie, applies the header rule and obeys the redirect policy. */
    fromPartition: (partition: string) => {
      if (partition === 'mcp-apps') {
        return {
          webRequest: { onBeforeRequest() {} },
          fetch: async ({ url }: Request, init: RequestInit) => {
            const origin = new Headers(init.headers).get('origin');

            system.external.push({
              url,
              credentials: init.credentials,
              origin,
            });

            return new Response(null, { status: 204 });
          },
        };
      }

      let prepare: Prepare;
      return {
        cookies: {
          get: async () => [
            { name: 'aos_session', value: 'token', session: true },
          ],
          set: async ({ expirationDate }: { expirationDate?: number }) => {
            system.keptUntil = expirationDate;
          },
        },
        webRequest: {
          onBeforeSendHeaders: (rule: Prepare) => {
            prepare = rule;
          },
        },
        fetch: async (target: string | Request, init: RequestInit) => {
          const { url, method, headers } = new Request(target, init);
          const requestHeaders = Object.fromEntries(headers);
          if (init.credentials === 'include') {
            requestHeaders.cookie = 'desktop=1';
          }

          prepare({ url, method, requestHeaders }, () => {});
          const path = new URL(url).pathname;
          if (path === '/api/desktop/commands' && init.signal) {
            system.channels.push(init.signal);
            return new Response(new ReadableStream());
          }

          init.signal?.addEventListener('abort', () =>
            system.dropped.push(path),
          );

          system.received.push({
            path,
            cookie: requestHeaders.cookie,
            origin: requestHeaders.Origin ?? requestHeaders.origin,
          });

          const answer = system.answer(path);
          if (answer.status === 302 && init.redirect === 'error') {
            throw new Error('Attempted to redirect');
          }

          return answer;
        },
      };
    },
  },
  shell: {
    openExternal: async (url: string) => {
      system.opened.push(url);
    },
  },
}));

const SERVER = 'https://company.test';
vi.stubGlobal('__SERVER_ORIGIN__', SERVER);
const { createDesktop } = await import('./desktop');
const { openWindowAccess, windowPage } = await import('./window-access');
const { registerBridge } = await import('./bridge');

const ANNA = '00000000-0000-4000-8000-000000000001';
const BORIS = '00000000-0000-4000-8000-000000000002';
const BUDGET = { key: 't1', title: 'Budget', body: 'Reply ready' };

const signedIn = (id: string) => () => Response.json(currentUser({ id }));
const empty = (status: number) => () => new Response(null, { status });

const logger = createLogger({ sinks: [], minLevel: 'error' });
const mainFrame = {};
const nestedFrame = { parent: mainFrame, origin: 'null' };
const APP = 'https://a1-h184756.scf.auiusercontent.com';
const appFrame = { parent: mainFrame, origin: APP };

function openDesktop() {
  let destroyed = () => {};
  const states: string[] = [];

  const window = {
    on() {},
    once: (_event: 'destroyed', listener: () => void) => {
      destroyed = listener;
    },
    send: (channel: string, state: { status: string }) => {
      if (channel === 'session') states.push(state.status);
    },
  } as unknown as WebContents;

  return {
    ...createDesktop(window, logger),
    states,
    closeWindow: () => destroyed(),
  };
}

/** The window of a signed-in employee; `request` passes the filter and then the handler, as in Electron. */
async function openWindow() {
  system.answer = signedIn(ANNA);
  const desktop = openDesktop();
  await desktop.actions.currentUser();
  system.received.length = 0;

  let filter: (
    details: Partial<OnBeforeRequestListenerDetails>,
    reply: (answer: { cancel: boolean }) => void,
  ) => void;

  let giveUp: (details: { id: number }) => void;
  let sentRequests = 0;
  let respond: (request: Request) => Promise<Response>;
  type OpenLink = (details: { url: string }) => { action: string };
  let openLink: OpenLink;
  let viewerCreated: (viewer: { webContents: WebContents }) => void;

  const window = {
    id: 1,
    mainFrame,
    session: {
      webRequest: {
        onBeforeRequest: (listener: typeof filter) => (filter = listener),
        onCompleted() {},
        onErrorOccurred: (listener: typeof giveUp) => (giveUp = listener),
      },
      protocol: {
        handle: (_scheme: string, handler: typeof respond) =>
          (respond = handler),
      },
      setPermissionRequestHandler() {},
      setPermissionCheckHandler() {},
    },
    setWindowOpenHandler: (handler: OpenLink) => (openLink = handler),
    on: (event: string, listener: typeof viewerCreated) => {
      if (event === 'did-create-window') viewerCreated = listener;
    },
  } as unknown as WebContents;

  await openWindowAccess({
    window,
    build: 'build',
    forward: desktop.forward,
    openInBrowser: desktop.actions.openInBrowser,
    logger,
  });

  return {
    ...desktop,
    openLink: (url: string) => openLink({ url }),
    /** The window that shows a PDF, right after the page opened it. */
    openViewer: () => {
      let openFromViewer: OpenLink;
      let leave: (event: { url: string; preventDefault: () => void }) => void;

      viewerCreated({
        webContents: {
          id: 2,
          once() {},
          on: (_event: 'will-navigate', listener: typeof leave) =>
            (leave = listener),
          setWindowOpenHandler: (handler: OpenLink) =>
            (openFromViewer = handler),
        } as unknown as WebContents,
      });

      return {
        openLink: (url: string) => openFromViewer({ url }),
        staysOnPage: (url: string) => {
          let stays = false;
          leave({ url, preventDefault: () => (stays = true) });
          return stays;
        },
      };
    },
    /** The page stops waiting for the request it sent `number`-th. */
    giveUp: (number: number) => giveUp({ id: number }),
    request: async (
      url: string,
      init?: RequestInit,
      sender: Partial<OnBeforeRequestListenerDetails> = {},
    ): Promise<Response | 'cancelled'> => {
      let cancelled = true;

      filter(
        {
          id: ++sentRequests,
          url,
          method: init?.method ?? 'GET',
          resourceType: 'xhr',
          webContentsId: 1,
          frame: mainFrame as OnBeforeRequestListenerDetails['frame'],
          initiatorOrigin: SERVER,
          ...sender,
        },
        ({ cancel }) => (cancelled = cancel),
      );

      return cancelled ? 'cancelled' : respond(new Request(url, init));
    },
  };
}

beforeEach(() => {
  system.opened.length = 0;
  system.shown.clear();
  system.received.length = 0;
  system.dropped.length = 0;
  system.external.length = 0;
  system.windows.length = 0;
  system.channels.length = 0;
  system.bridge.clear();
  system.keptUntil = undefined;
});

// Catches: a link from an answer or an app starts a program or opens a file on the employee's computer.
it.each([
  { target: '/tasks/7', opened: 'https://company.test/tasks/7' },
  { target: 'https://example.org/a', opened: 'https://example.org/a' },
  { target: 'mailto:ann@example.org', opened: 'mailto:ann@example.org' },
  { target: 'file:///C:/Windows/system32/calc.exe', opened: null },
  { target: 'javascript:alert(1)', opened: null },
  { target: 'ms-settings:privacy', opened: null },
  { target: '\\\\host\\share\\run.exe', opened: null },
  { target: 'tasks/7', opened: null },
])('opens $target in the browser as $opened', async ({ target, opened }) => {
  const attempt = openDesktop().actions.openInBrowser(target);

  if (opened === null) await expect(attempt).rejects.toThrow('Invalid link.');
  else await attempt;

  expect(system.opened).toEqual(opened === null ? [] : [opened]);
});

// Catches: a link with a target or a script's window.open gets a window of the app or starts a program.
it.each([
  { target: 'https://example.org/a', opened: ['https://example.org/a'] },
  { target: 'file:///C:/Windows/system32/calc.exe', opened: [] },
])('a new window for $target opens $opened outside', async (row) => {
  const { openLink } = await openWindow();

  expect(openLink(row.target)).toEqual({ action: 'deny' });
  expect(system.opened).toEqual(row.opened);
});

// Catches: the window of a PDF shows a foreign page or the page of the app, holds the bridge or opens more windows.
it.each([
  { url: `blob:${SERVER}/7d1f`, opens: true },
  { url: 'blob:https://example.org/7d1f', opens: false },
  { url: 'https://example.org/a.pdf', opens: false },
  { url: `${SERVER}/`, opens: false },
])('a window for a PDF opens $url: $opens', async ({ url, opens }) => {
  const { openLink, openViewer, request } = await openWindow();

  expect(openLink('about:blank')).toMatchObject({
    action: 'allow',
    overrideBrowserWindowOptions: { webPreferences: { preload: undefined } },
  });

  const viewer = openViewer();

  expect(viewer.staysOnPage(url)).toBe(!opens);

  const answer = await request(url, undefined, {
    resourceType: 'mainFrame',
    webContentsId: 2,
    initiatorOrigin: undefined,
  });

  expect(answer !== 'cancelled').toBe(opens);
  expect(viewer.openLink('about:blank')).toEqual({ action: 'deny' });
});

// Catches: a page inside a frame or another window calls the employee's computer through the bridge.
it.each([
  { caller: 'the page', event: {}, opened: ['https://example.org/a'] },
  {
    caller: 'a frame inside the page',
    event: { senderFrame: { url: windowPage } },
    opened: [],
  },
  {
    caller: 'another page in the window',
    page: 'https://example.org/',
    event: {},
    opened: [],
  },
  { caller: 'another window', event: { sender: {} }, opened: [] },
])('the bridge answers $caller with $opened', async (row) => {
  const mainFrame = { url: row.page ?? windowPage };
  const window = { mainFrame } as unknown as WebContents;
  registerBridge(window, windowPage, openDesktop().actions, logger);

  const reply = await system.bridge.get('openInBrowser')?.(
    { sender: window, senderFrame: mainFrame, ...row.event },
    'https://example.org/a',
  );

  expect(reply).toMatchObject({ ok: row.opened.length > 0 });
  expect(system.opened).toEqual(row.opened);
});

// Catches: another page of the browser signs the app in to an account of its choice, or the sign-in ends with the app.
it('signs in only with the answer to its own request and keeps the session', async () => {
  system.answer = (path) =>
    path === '/api/auth/me' ? signedIn(ANNA)() : empty(204)();

  const { actions } = openDesktop();
  const signingIn = actions.signIn();
  await vi.waitFor(() => expect(system.opened).toHaveLength(1));
  const page = new URL(system.opened[0]!).searchParams;
  const code = 'c'.repeat(43);

  const answerWith = (state: string) =>
    fetch(
      `http://127.0.0.1:${page.get('port')}/callback?${new URLSearchParams({ code, state })}`,
    );

  expect((await answerWith('s'.repeat(43))).status).toBe(400);
  expect(system.received).toEqual([]);
  expect((await answerWith(page.get('state')!)).status).toBe(200);

  expect(await signingIn).toMatchObject({ id: ANNA });
  const inAMonth = Date.now() / 1000 + 30 * 24 * 60 * 60;
  expect(system.keptUntil).toBeGreaterThan(inAMonth);
});

// Catches: the window's request loses the employee's session, or the page can read that session.
it('sends an API request with the session of the app and keeps the session from the page', async () => {
  const { request } = await openWindow();

  system.answer = () =>
    new Response('quota', {
      status: 409,
      headers: { 'Set-Cookie': 'desktop=2', 'Content-Type': 'text/plain' },
    });

  const answer = await request(`${SERVER}/api/threads`, {
    method: 'POST',
    headers: { cookie: 'page=1', origin: 'https://page.test' },
  });

  expect(system.received).toEqual([
    { path: '/api/threads', cookie: 'desktop=1', origin: SERVER },
  ]);

  if (answer === 'cancelled') throw new Error('The request was cancelled.');

  expect(answer.status).toBe(409);
  expect(await answer.text()).toBe('quota');
  expect(answer.headers.get('content-type')).toBe('text/plain');
  expect(answer.headers.get('set-cookie')).toBeNull();
});

// Catches: a page inside a frame acts as the employee, or the window reaches what belongs to the main process.
it.each([
  {
    sender: 'a frame',
    url: `${SERVER}/api/threads`,
    details: { frame: nestedFrame, initiatorOrigin: 'null' },
  },
  {
    sender: 'a frame that has loaded no page yet',
    url: `${SERVER}/api/threads`,
    details: { initiatorOrigin: 'null' },
  },
  {
    sender: 'an MCP App',
    url: `${SERVER}/api/auth/me`,
    details: { frame: appFrame, initiatorOrigin: APP },
  },
  {
    sender: 'a page inside an MCP App',
    url: `${SERVER}/api/auth/me`,
    details: {
      frame: { parent: appFrame, origin: 'https://example.org' },
      initiatorOrigin: 'https://example.org',
    },
  },
  {
    sender: 'an MCP App through a socket',
    url: 'wss://company.test/api/events',
    details: { frame: appFrame, initiatorOrigin: APP },
  },
  {
    sender: 'the main frame that leaves for the site of frames',
    url: `${APP}/shim.html`,
    details: { resourceType: 'mainFrame' },
  },
  {
    sender: 'a frame that is not an MCP App',
    url: 'https://example.org/data',
    details: { frame: nestedFrame, initiatorOrigin: 'null' },
  },
  { sender: 'the window', url: `${SERVER}/api/desktop/commands` },
  { sender: 'the window', url: `${SERVER}/api/auth/desktop/exchange` },
  { sender: 'the window', url: `${SERVER}/api//%64esktop/commands` },
  { sender: 'the window', url: 'https://company.test.example.org/api/threads' },
])('refuses $url from $sender', async ({ url, details }) => {
  const { request } = await openWindow();
  system.answer = empty(204);

  expect(
    await request(
      url,
      undefined,
      details as Partial<OnBeforeRequestListenerDetails>,
    ),
  ).toBe('cancelled');

  expect(system.received).toEqual([]);
});

// Catches: an MCP App reads another site without its consent or with somebody's cookies.
it('loads what an MCP App asks for outside the session, on behalf of the app', async () => {
  const { request } = await openWindow();

  await request('https://example.org/data', undefined, {
    frame: appFrame as OnBeforeRequestListenerDetails['frame'],
    initiatorOrigin: APP,
  });

  expect(system.received).toEqual([]);

  expect(system.external).toEqual([
    { url: 'https://example.org/data', credentials: 'omit', origin: APP },
  ]);
});

// Catches: a site that an MCP App contacts receives the employee's certificate from the Windows store.
it.each([
  { site: 'example.org:443', answers: [undefined] },
  { site: 'company.test:8443', answers: [undefined] },
  { site: 'company.test:443', answers: 'the choice of Electron' },
])('answers $site that asks for a certificate', async ({ site, answers }) => {
  await openWindow();
  const chosen: unknown[] = [];
  let decided = false;

  system.certificateRule?.(
    { preventDefault: () => (decided = true) },
    null,
    site,
    [{ subjectName: 'Anna' }],
    (certificate) => chosen.push(certificate),
  );

  expect(decided ? chosen : 'the choice of Electron').toEqual(answers);
});

// Catches: the server's redirect takes the session elsewhere, or one redirected request puts the app offline.
it('answers a redirect with an error and stays connected', async () => {
  const { request, states } = await openWindow();

  system.answer = () =>
    new Response(null, { status: 302, headers: { Location: '/api/other' } });

  const answer = await request(`${SERVER}/api/threads`);

  expect(answer).toMatchObject({ type: 'error' });
  expect(states).toEqual(['signed-in']);
});

// Catches: a file taken back from the composer still reaches the server, or taking one back stops the other.
it('stops at the server the request the page gave up and no other', async () => {
  const { request, giveUp } = await openWindow();
  system.answer = () => new Response(new ReadableStream());
  const url = `${SERVER}/api/files`;
  await request(url, { method: 'POST' });
  await request(`${SERVER}/api/threads`);
  await request(url, { method: 'POST' });

  giveUp(2);
  expect(system.dropped).toEqual(['/api/threads']);
  giveUp(3);
  expect(system.dropped).toEqual(['/api/threads', '/api/files']);
});

// Catches: a message on its way lost with the session that another request has found ended, a late answer that signs
// the employee out again, or the stream of an ended session left open.
it('an ended session answers what it was asked before and nothing after', async () => {
  const { request, states } = await openWindow();
  let reply = (_answer: Response) => {};
  const sending = new Promise<Response>((resolve) => (reply = resolve));

  system.answer = (path) =>
    path === '/api/events'
      ? new Response(new ReadableStream())
      : path === '/api/threads/t1/messages'
        ? (sending as unknown as Response)
        : new Response(null, { status: 401 });

  await request(`${SERVER}/api/events`);

  const message = request(`${SERVER}/api/threads/t1/messages`, {
    method: 'POST',
  });

  expect(await request(`${SERVER}/api/threads`)).toMatchObject({ status: 401 });
  system.received.length = 0;
  expect(await request(`${SERVER}/api/spend`)).toMatchObject({ status: 401 });
  reply(new Response(null, { status: 202 }));

  expect(await message).toMatchObject({ status: 202 });
  expect(system.received).toEqual([]);
  // The signal of the sign-in's answered `/api/auth/me` fires with the session too.
  expect(system.dropped).toEqual(['/api/auth/me', '/api/events']);
  expect(states).toEqual(['signed-in', 'signed-out']);
});

// Catches: one failed request of the window stops the programs that agents run on this computer.
it('keeps the command channel when a request of the window fails', async () => {
  const { actions, request, states } = await openWindow();

  system.answer = () => {
    throw new Error('net::ERR_CONNECTION_RESET');
  };

  await request(`${SERVER}/api/threads`);
  expect(states).toEqual(['signed-in', 'reconnecting']);
  system.answer = signedIn(ANNA);
  await actions.currentUser();

  expect(system.channels.map(({ aborted }) => aborted)).toEqual([false]);
});

// Catches: the next employee at this computer reads the previous one's PDF files or titles of conversations, or a
// program started for the previous one works on.
it.each([
  {
    end: 'sign-out',
    act: async ({ actions }: ReturnType<typeof openDesktop>) => {
      system.answer = empty(204);
      await actions.signOut();
    },
  },
  {
    end: 'an expired session',
    act: async ({ actions }: ReturnType<typeof openDesktop>) => {
      system.answer = empty(401);
      await expect(actions.signOut()).rejects.toThrow('Please sign in again.');
    },
  },
  {
    end: 'another employee',
    act: async ({ actions }: ReturnType<typeof openDesktop>) => {
      system.answer = signedIn(BORIS);
      await actions.currentUser();
    },
  },
  {
    end: 'closing the app',
    act: async ({ closeWindow, finish }: ReturnType<typeof openDesktop>) => {
      closeWindow();
      await finish();
    },
  },
])(
  '$end closes the notifications, PDF windows and command channel',
  async ({ act }) => {
    system.answer = signedIn(ANNA);
    const desktop = openDesktop();
    await desktop.actions.currentUser();
    await desktop.actions.showNotification(BUDGET);
    expect([...system.shown]).toEqual(['Budget']);
    const pdf = { close: () => (system.windows = []) };
    system.windows = [pdf];

    await act(desktop);

    expect([...system.shown]).toEqual([]);
    expect(system.windows).toEqual([]);
    expect(system.channels[0]?.aborted).toBe(true);
  },
);

// Catches: a late event of an ended session shows a conversation's title on the sign-in screen.
it('shows no notification without a session', async () => {
  const { actions } = openDesktop();

  await expect(actions.showNotification(BUDGET)).rejects.toThrow(
    'The chat is unavailable.',
  );

  expect([...system.shown]).toEqual([]);
});
