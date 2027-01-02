import { mkdir } from 'node:fs/promises';
import {
  BrowserWindow,
  dialog,
  Notification,
  session,
  shell,
  type WebContents,
} from 'electron';

import {
  apiErrorFields,
  mcpConnectKey,
  requestBody,
  safeHref,
  type ApiMethod,
} from '@overture-os/client';
import type { Logger } from '@overture-os/common';
import {
  CurrentUserSchema,
  IdentityErrorCode,
  type CliConversation,
  type CurrentUser,
} from '@overture-os/contracts';

import {
  UPLOAD_ID_HEADER,
  type DesktopActions,
  type DesktopSession,
} from '../shared/desktop';

import { attentionDot } from './attention-dot';
import { browserLogin } from './browser-login';
import { createConversations } from './cli/conversations';
import { placeOf, preparePlace } from './cli/place';
import { createReadiness } from './cli/readiness';
import { receiveCommands, type AskServer } from './command-channel';
import {
  changeProject,
  employeeFolder,
  readProject,
} from './employee-projects';
import { readInstallationId } from './installation';
import { connectInBrowser } from './mcp-connect';
import { placeInFolder } from './project-folder/folder-path';
import { runCommand } from './run-command';
import { sendUpload } from './upload';

declare global {
  /** The company server's address; the build fixes it. */
  const __SERVER_ORIGIN__: string;
}

/** Only messages chosen here may cross the bridge. */
export class DesktopError extends Error {}

export function createDesktop(
  window: WebContents,
  logger: Logger,
): {
  actions: DesktopActions;
  /**
   * Sends the window's own API request to the server; the window never holds the session. `cancelled` tells that the
   * page no longer waits for the answer.
   */
  forward: (request: Request, cancelled: AbortSignal) => Promise<Response>;
  /** Ends the programs of the CLIs and tells the server so before the app closes. */
  finish: () => Promise<void>;
} {
  const api = session.fromPartition('persist:desktop-api', { cache: false });

  api.webRequest.onBeforeSendHeaders(
    ({ method, requestHeaders, url }, next) => {
      if (new URL(url).origin !== __SERVER_ORIGIN__) {
        return next({ cancel: true });
      }
      if (method !== 'GET') requestHeaders.Origin = __SERVER_ORIGIN__;

      next({ requestHeaders });
    },
  );

  const conversations = createConversations(
    (change) => {
      if (!window.isDestroyed()) window.send('cli', change);
    },
    logger.child({ service: 'desktop.cli' }),
  );

  const readiness = createReadiness(logger.child({ service: 'desktop.cli' }));

  let profile: CurrentUser | null = null;
  /** Ends with the session and with a lost connection: the event streams, the uploads, the sign-ins to MCP servers. */
  let lifetime = new AbortController();
  /** Ends with a lost connection alone: any other request of an ended session still gets its answer. */
  let connection = new AbortController();
  /** Ends with the session alone: a failed request of the window does not stop an action a command has started. */
  let commands: AbortController | undefined;
  let signingOut = false;
  let login: AbortController | undefined;
  let reconnect: NodeJS.Timeout | undefined;
  let offlineReason: string | undefined;

  function notify(state: DesktopSession) {
    window.send('session', state);
  }

  const notifications = new Map<string, Notification>();

  function closeNotification(key: string) {
    notifications.get(key)?.close();
    notifications.delete(key);
  }

  function closeProfile() {
    for (const key of notifications.keys()) closeNotification(key);

    // The other windows show this employee's PDF files.
    for (const other of BrowserWindow.getAllWindows()) {
      if (other.webContents !== window) other.close();
    }

    clearTimeout(reconnect);
    reconnect = undefined;
    login?.abort();
    lifetime.abort();
    lifetime = new AbortController();
    profile = null;
  }

  function closeCommandChannel() {
    commands?.abort();
    commands = undefined;
    conversations.disconnect();
  }

  let unsavedPrompt:
    Parameters<DesktopActions['setUnsavedChangesPrompt']>[0] | undefined;

  window.on('will-prevent-unload', (event) => {
    const owner = BrowserWindow.fromWebContents(window);
    if (!owner || !unsavedPrompt) return;

    const { title, message, stay, leave } = unsavedPrompt;

    const choice = dialog.showMessageBoxSync(owner, {
      type: 'question',
      title,
      message,
      buttons: [stay, leave],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });

    if (choice === 1) event.preventDefault();
  });

  // The command channel outlives the window: `finish` still tells the server how the turns ended.
  window.once('destroyed', closeProfile);

  function signedOut() {
    closeProfile();
    closeCommandChannel();
    BrowserWindow.fromWebContents(window)?.setOverlayIcon(null, '');
    notify({ status: 'signed-out', expired: !signingOut });
  }

  /** Attempts repeat every two seconds; only a new reason is worth a record. */
  function disconnected(error: unknown) {
    if (reconnect) return;

    lifetime.abort();
    lifetime = new AbortController();
    connection.abort();
    connection = new AbortController();
    notify({ status: 'reconnecting' });
    const reason = String(error);
    if (reason !== offlineReason) {
      logger.info('desktop disconnected', { userId: profile?.id, error });
    }

    offlineReason = reason;

    reconnect = setTimeout(() => {
      reconnect = undefined;

      void currentUser().catch((error: unknown) => {
        if (!window.isDestroyed()) disconnected(error);
      });
    }, 2000);
  }

  /** The app is offline without these two answers; any other request fails alone. */
  const holdsConnection = (url: string) =>
    ['/api/auth/me', '/api/events'].includes(new URL(url).pathname);

  /**
   * Any answer comes back as the server gave it; an ended session and a lost connection act on the app first, unless
   * the request belongs to a session that has already ended.
   */
  async function send(
    url: string,
    signal: AbortSignal,
    ask: () => Promise<Response>,
  ): Promise<Response> {
    const opened = lifetime;

    const response = await ask().catch((error: unknown) => {
      signal.throwIfAborted();
      if (opened !== lifetime) throw error;
      if (!holdsConnection(url) && String(error).includes('redirect')) {
        throw new DesktopError('The server redirected this request.');
      }

      disconnected(error);
      throw new DesktopError('The server is unavailable.');
    });

    signal.throwIfAborted();
    if (opened !== lifetime) return response;
    if (response.status === 401) {
      // The end of the session stops the request that opened it, so this answer is read before it.
      const body = await response.arrayBuffer();
      signal.throwIfAborted();
      if (opened === lifetime) signedOut();

      return new Response(body, response);
    }
    if (response.status >= 500 && holdsConnection(url)) {
      disconnected(new Error(`The server answered ${response.status}`));
      throw new DesktopError('The server is unavailable.');
    }

    return response;
  }

  async function forward(
    request: Request,
    cancelled: AbortSignal,
  ): Promise<Response> {
    const { method, url } = request;
    const { pathname: path } = new URL(url);
    const start = Date.now();
    if (!profile) {
      return Response.json(
        {
          statusCode: 401,
          errorCode: IdentityErrorCode.AUTH_REQUIRED,
          message: 'Authentication required',
        },
        { status: 401 },
      );
    }

    try {
      const closed = new AbortController();
      const { signal: active } = activeSession();

      const endsWithSession =
        path === '/api/events' || request.headers.has(UPLOAD_ID_HEADER);

      const signal = AbortSignal.any([
        endsWithSession ? active : connection.signal,
        cancelled,
        closed.signal,
      ]);

      const headers = new Headers(request.headers);
      headers.delete('cookie');
      headers.delete('origin');
      const uploadId = headers.get(UPLOAD_ID_HEADER);
      headers.delete(UPLOAD_ID_HEADER);

      const response = await send(url, signal, () =>
        uploadId === null
          ? api.fetch(request, {
              headers,
              signal,
              redirect: 'error',
              credentials: 'include',
            })
          : sendUpload(api, request, {
              headers,
              signal,
              onProgress: (percent) =>
                window.send('uploadProgress', uploadId, percent),
            }),
      );

      logger.debug('desktop window request answered', {
        method,
        path,
        status: response.status,
        durationMs: Date.now() - start,
        userId: profile?.id,
      });

      const { status, statusText } = response;

      const answer = {
        status,
        statusText,
        headers: new Headers(response.headers),
      };

      answer.headers.delete('set-cookie');
      if (!response.body) return new Response(null, answer);

      const ended = (error: unknown) => {
        if (response.ok && path === '/api/events' && !signal.aborted) {
          disconnected(error);
        }
      };

      const reader = response.body.getReader();

      const relay = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const { done, value } = await reader.read();
            if (!done) {
              controller.enqueue(value);
              return;
            }

            controller.close();
            ended(new Error('The event stream ended'));
          } catch (error) {
            controller.error(error);
            ended(error);
          }
        },
        // When the window stops reading, the server's stream closes with it.
        cancel: () => closed.abort(),
      });

      return new Response(relay, answer);
    } catch (error) {
      if (cancelled.aborted) {
        logger.debug('desktop window request cancelled', { method, path });
      } else {
        logger.info('desktop window request failed', { method, path, error });
      }

      return Response.error();
    }
  }

  async function request(
    path: string,
    method: ApiMethod,
    signal: AbortSignal,
    body?: unknown,
  ): Promise<Response> {
    const url = __SERVER_ORIGIN__ + path;

    const response = await send(url, signal, () =>
      api.fetch(url, {
        method,
        signal,
        redirect: 'error',
        credentials: 'include',
        ...requestBody(body),
      }),
    );

    if (response.ok) return response;
    if (response.status === 401 && path === '/api/auth/me') return response;

    const refusal = apiErrorFields(
      await response.json().catch(() => undefined),
    );

    logger.info('desktop request refused', {
      method,
      status: response.status,
      code: refusal?.code,
      reason: refusal?.reason,
      userId: profile?.id,
    });

    throw new DesktopError(
      response.status === 401
        ? 'Please sign in again.'
        : 'The server could not complete this request.',
    );
  }

  /** An answer comes as it is: a failure here says nothing of the window's connection. */
  const askServer: AskServer = (path, init) =>
    api.fetch(__SERVER_ORIGIN__ + path, {
      ...init,
      redirect: 'error',
      credentials: 'include',
    });

  function openCommandChannel(userId: string) {
    const channel = new AbortController();
    commands = channel;
    const { signal } = channel;

    const send: AskServer = async (path, init) => {
      const response = await askServer(path, init);
      if (response.status === 401 && !signal.aborted && !window.isDestroyed()) {
        signedOut();
      }

      return response;
    };

    // The server hears of this employee only after the programs of the one before have ended.
    void conversations.enter(userId).then(() =>
      receiveCommands({
        runId: conversations.runId(),
        send,
        runCommand: (command, run) =>
          runCommand(command, run, { userId, send, conversations }),
        onOpen: () => conversations.connect(send),
        logger: logger.child({ service: 'desktop.commands', userId }),
        signal,
      }),
    );
  }

  async function currentUser() {
    const { signal } = lifetime;
    const response = await request('/api/auth/me', 'GET', signal);
    if (response.status === 401) {
      offlineReason = undefined;
      return null;
    }

    const user = CurrentUserSchema.parse(await response.json());
    signal.throwIfAborted();

    if (profile?.id !== user.id) {
      if (profile) {
        closeProfile();
        closeCommandChannel();
      }

      const active = lifetime.signal;

      await mkdir(employeeFolder(user.id), {
        recursive: true,
      }).catch((error: NodeJS.ErrnoException) => {
        // The original message holds the folder's path, which must not reach the log.
        throw new Error(`Profile folder not created: ${error.code}`);
      });

      active.throwIfAborted();
    }

    profile = user;

    if (!commands) {
      openCommandChannel(user.id);
      readiness.checkAll();
    }

    offlineReason = undefined;
    logger.info('desktop profile opened', { userId: user.id });
    notify({ status: 'signed-in', user });
    return user;
  }

  /** The server's cookie ends with the app; kept for a year, it lives until the server ends the session. */
  async function keepSession() {
    const url = __SERVER_ORIGIN__;

    for (const cookie of await api.cookies.get({ url })) {
      if (!cookie.session) continue;

      const { name, value, path, secure, httpOnly, sameSite } = cookie;
      const expirationDate = Date.now() / 1000 + 365 * 24 * 60 * 60;

      await api.cookies.set({
        url,
        name,
        value,
        path,
        secure,
        httpOnly,
        sameSite,
        expirationDate,
      });
    }
  }

  async function signIn() {
    if (profile || login) throw new DesktopError('Sign-in is already active.');

    // What an ended session still waits for must not answer in the next one.
    connection.abort();
    connection = new AbortController();
    login = new AbortController();
    const { signal } = login;

    try {
      const body = await browserLogin(
        __SERVER_ORIGIN__,
        await readInstallationId(),
        signal,
        logger,
      );

      signal.throwIfAborted();
      await request('/api/auth/desktop/exchange', 'POST', signal, body);
      await keepSession();
      return await currentUser();
    } catch (error) {
      if (signal.aborted && !(error instanceof DesktopError)) return null;

      throw error;
    } finally {
      login = undefined;
    }
  }

  function activeSession() {
    if (!profile || reconnect) {
      throw new DesktopError('The chat is unavailable.');
    }

    return { signal: lifetime.signal, userId: profile.id };
  }

  /** The employee at this computer, with or without a connection. */
  function activeEmployee(): string {
    if (!profile) throw new DesktopError('The chat is unavailable.');

    return profile.id;
  }

  /** Leads the conversation for the employee of the window alone. */
  function ledConversation(conversation: CliConversation) {
    activeEmployee();
    return conversations.lead(conversation);
  }

  function findConversation(conversationId: string) {
    activeEmployee();
    return conversations.find(conversationId);
  }

  async function focusWindow() {
    const owner = BrowserWindow.fromWebContents(window);
    if (owner?.isMinimized()) owner.restore();

    owner?.focus();
  }

  async function openInBrowser(target: string) {
    const address = target.startsWith('/')
      ? __SERVER_ORIGIN__ + target
      : target;

    const url = URL.parse(address);
    if (!url || !safeHref(url.href)) throw new DesktopError('Invalid link.');

    await shell.openExternal(url.href);
  }

  /** Opens the system's window on the folder chosen before; `null` — closed without a choice. */
  async function chooseFolder(folder: string | null): Promise<string | null> {
    const { userId } = activeSession();
    const owner = BrowserWindow.fromWebContents(window);
    if (!owner) return null;

    const { canceled, filePaths } = await dialog.showOpenDialog(owner, {
      properties: ['openDirectory'],
      ...(folder !== null && { defaultPath: folder }),
    });

    const [chosen] = filePaths;
    // The session may have ended under the open window: nobody else learns the path.
    if (canceled || chosen === undefined || profile?.id !== userId) return null;

    return chosen;
  }

  /** The sign-ins the browser holds open, by `mcpConnectKey`. */
  const connections = new Map<string, AbortController>();

  const actions: DesktopActions = {
    async setUnsavedChangesPrompt(prompt) {
      unsavedPrompt = prompt;
    },
    async beginMcpConnect(target) {
      const { signal: sessionSignal, userId } = activeSession();
      const key = mcpConnectKey(target);
      if (connections.has(key)) {
        throw new DesktopError('Connection is already open.');
      }

      const controller = new AbortController();
      connections.set(key, controller);
      const signal = AbortSignal.any([sessionSignal, controller.signal]);

      try {
        const result = await connectInBrowser(
          __SERVER_ORIGIN__,
          target,
          userId,
          signal,
          logger,
        );

        if (signal.aborted) return 'cancelled';

        await focusWindow();
        return result;
      } catch (error) {
        if (signal.aborted) return 'cancelled';

        throw error;
      } finally {
        if (connections.get(key) === controller) connections.delete(key);
      }
    },
    async cancelMcpConnect(target) {
      const key = mcpConnectKey(target);
      connections.get(key)?.abort();
      connections.delete(key);
    },
    openInBrowser,
    focusWindow,
    async showNotification({ key, title, body }) {
      activeSession();
      closeNotification(key);
      const notification = new Notification({ id: key, title, body });

      notification.on('click', () => {
        logger.info('notification clicked', { key });
        window.send('notificationClick', key);
      });

      notification.on('failed', (_event, error) =>
        logger.error('notification not shown', { key, error }),
      );

      notifications.set(key, notification);
      notification.show();
    },
    async closeNotification(key) {
      closeNotification(key);
    },
    async setAttention({ count, label }) {
      BrowserWindow.fromWebContents(window)?.setOverlayIcon(
        count > 0 ? attentionDot() : null,
        label,
      );
    },
    readProject: async (projectId) =>
      readProject(activeSession().userId, projectId),
    chooseFolder: () => chooseFolder(null),
    async chooseProjectFolder(projectId) {
      const { userId } = activeSession();
      const { folder } = await readProject(userId, projectId);
      const chosen = await chooseFolder(folder);
      if (chosen === null) return null;

      await changeProject(userId, projectId, (project) => ({
        ...project,
        folder: chosen,
      }));

      return chosen;
    },
    async chooseProjectFile(projectId) {
      const { userId } = activeSession();
      const owner = BrowserWindow.fromWebContents(window);
      if (!owner) return { status: 'cancelled' };

      const { folder } = await readProject(userId, projectId);
      if (folder === null) {
        throw new DesktopError('The project has no folder on this computer.');
      }

      const { canceled, filePaths } = await dialog.showOpenDialog(owner, {
        properties: ['openFile'],
        defaultPath: folder,
      });

      const [chosen] = filePaths;
      if (canceled || chosen === undefined || profile?.id !== userId) {
        return { status: 'cancelled' };
      }

      const place = await placeInFolder(folder, chosen).catch(
        (error: NodeJS.ErrnoException) => {
          // The original message holds the full path, which must not reach the log.
          throw new Error(`Chosen file not checked: ${error.code}`);
        },
      );

      if (place) return { status: 'chosen', path: place.path };

      logger.info('file outside the project folder refused', { projectId });
      return { status: 'outside' };
    },
    saveProjectSidebar: async (projectId, change) =>
      changeProject(activeSession().userId, projectId, (project) => ({
        ...project,
        sidebar: { ...project.sidebar, ...change },
      })),
    cliState: async (executor) => readiness.state(executor),
    checkCli: readiness.check,
    async preparePlace(placeId, source, files) {
      const { signal, userId } = activeSession();

      const prepared = await preparePlace(
        { placeId, source, files },
        { userId, send: askServer, signal, logger },
      );

      // The window gets only the status.
      return prepared.status === 'ready' ? { status: 'ready' } : prepared;
    },
    placeOf: async (placeId) => placeOf(activeEmployee(), placeId),
    async openCli(conversation) {
      const led = findConversation(conversation.conversationId);
      led?.learn(conversation);
      return led?.snapshot() ?? null;
    },
    sendCli: async (conversation, message) =>
      ledConversation(conversation).write(message),
    async interruptCli(conversationId) {
      findConversation(conversationId)?.stop();
    },
    compactCli: async (conversation) => ledConversation(conversation).compact(),
    decideCli: async (conversationId, requestId, answer) =>
      findConversation(conversationId)?.decide(requestId, answer) ?? 'gone',
    chooseCli: async (conversation, choice) =>
      ledConversation(conversation).choose(choice),
    async sendHeldCli(conversationId, messageId) {
      findConversation(conversationId)?.sendHeld(messageId);
    },
    async deleteHeldCli(conversationId, messageId) {
      findConversation(conversationId)?.deleteHeld(messageId);
    },
    currentUser,
    signIn,
    async cancelSignIn() {
      login?.abort();
    },
    async signOut() {
      const { signal: active, userId } = activeSession();
      signingOut = true;

      try {
        // Without the session the server would not take the last events.
        await conversations.close();
        closeCommandChannel();
        await request('/api/auth/sign-out', 'POST', active);
        logger.info('desktop signed out', { userId });
        signedOut();
      } finally {
        signingOut = false;
        // The server has refused to end the session: the employee works on.
        if (profile && !commands) openCommandChannel(userId);
      }
    },
  };

  async function finish() {
    await conversations.close();
    closeCommandChannel();
  }

  return { actions, forward, finish };
}
