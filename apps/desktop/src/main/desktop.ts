import { openAsBlob } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  session,
  shell,
  type WebContents,
} from 'electron';
import {
  apiErrorFields,
  readFilePrefix,
  decodeFilePreview,
  TEXT_PREVIEW_BYTES,
  createChatApi,
  createLibraryReads,
  exportFileName,
  fileContentUrl,
  fileUpload,
  messagePath,
  messageSeqOf,
  safeHref,
  sourceKeyOf,
  type FeedSource,
  threadIdOf,
  requestBody,
  threadExportPath,
  threadImport,
  threadImportSizeRefusal,
  threadPath,
  threadRefusal,
  type ApiMethod,
  type ApiRequestInput,
  type EmptyRequest,
  type JsonRequest,
  type ThreadRefusal,
} from '@overture-os/client';
import type { Logger } from '@overture-os/common';
import {
  CurrentUserSchema,
  nameWinner,
  type CurrentUser,
} from '@overture-os/contracts';
import type { DesktopActions, DesktopSession } from '../shared/desktop';
import { connectInBrowser } from './mcp-connect';
import { browserLogin } from './browser-login';
import { watchThread } from './chat-stream';

declare const __SERVER_ORIGIN__: string;

/** Only messages chosen here may cross the bridge. */
export class DesktopError extends Error {
  constructor(
    message: string,
    readonly refusal?: ThreadRefusal,
  ) {
    super(message);
  }
}

/** The original message holds the file's path, which must not reach the log. */
export function withoutPath(operation: string) {
  return (error: NodeJS.ErrnoException): never => {
    throw new Error(`${operation}: ${error.code}`);
  };
}

export function createDesktop(
  window: WebContents,
  logger: Logger,
): DesktopActions {
  const api = session.fromPartition('persist:desktop-api', { cache: false });
  api.webRequest.onBeforeSendHeaders(
    ({ method, requestHeaders, url }, next) => {
      if (new URL(url).origin !== __SERVER_ORIGIN__)
        return next({ cancel: true });
      if (method !== 'GET') requestHeaders.Origin = __SERVER_ORIGIN__;
      next({ requestHeaders });
    },
  );

  let profile: CurrentUser | null = null;
  let lifetime = new AbortController();
  let login: AbortController | undefined;
  const streams = new Map<string | null, AbortController>();
  let reconnect: NodeJS.Timeout | undefined;
  let offlineReason: string | undefined;

  function notify(state: DesktopSession) {
    window.send('session', state);
  }

  function closeStreams() {
    for (const controller of streams.values()) controller.abort();
    streams.clear();
  }

  function closeProfile() {
    clearTimeout(reconnect);
    reconnect = undefined;
    login?.abort();
    closeStreams();
    lifetime.abort();
    lifetime = new AbortController();
    profile = null;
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
  window.once('destroyed', closeProfile);

  function signedOut() {
    closeProfile();
    notify({ status: 'signed-out' });
  }

  /** Attempts repeat every two seconds; only a new reason is worth a record. */
  function disconnected(error: unknown) {
    if (reconnect) return;
    closeStreams();
    lifetime.abort();
    lifetime = new AbortController();
    notify({ status: 'reconnecting' });
    const reason = String(error);
    if (reason !== offlineReason)
      logger.info('desktop disconnected', { userId: profile?.id, error });
    offlineReason = reason;
    reconnect = setTimeout(() => {
      reconnect = undefined;
      void currentUser().catch((error: unknown) => {
        if (!window.isDestroyed()) disconnected(error);
      });
    }, 2000);
  }

  async function request(
    path: string,
    method: ApiMethod,
    signal: AbortSignal,
    body?: unknown,
  ): Promise<Response> {
    const response = await api
      .fetch(__SERVER_ORIGIN__ + path, {
        method,
        signal,
        redirect: 'error',
        credentials: 'include',
        ...requestBody(body),
      })
      .catch((error: unknown) => {
        signal.throwIfAborted();
        disconnected(error);
        throw new DesktopError('The server is unavailable.');
      });
    signal.throwIfAborted();
    if (!response.ok) {
      let refusal: ThreadRefusal | undefined;
      if (response.status === 401) {
        signedOut();
        if (path === '/api/auth/me') return response;
      } else if (
        response.status >= 500 &&
        (path === '/api/auth/me' ||
          path === '/api/events' ||
          path.startsWith('/api/events?'))
      ) {
        disconnected(new Error(`The server answered ${response.status}`));
        throw new DesktopError('The server is unavailable.');
      } else {
        const body: unknown = await response.json().catch(() => undefined);
        signal.throwIfAborted();
        refusal = threadRefusal(apiErrorFields(body));
      }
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
        refusal,
      );
    }
    return response;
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
      if (profile) closeProfile();
      const active = lifetime.signal;
      await mkdir(join(app.getPath('userData'), 'profiles', user.id), {
        recursive: true,
      }).catch(withoutPath('Profile folder not created'));
      active.throwIfAborted();
    }
    profile = user;
    offlineReason = undefined;
    logger.info('desktop profile opened', { userId: user.id });
    notify({ status: 'signed-in', user });
    return user;
  }

  async function signIn() {
    if (profile || login) throw new DesktopError('Sign-in is already active.');
    login = new AbortController();
    const { signal } = login;
    try {
      const body = await browserLogin(__SERVER_ORIGIN__, signal, logger);
      signal.throwIfAborted();
      await request('/api/auth/desktop/exchange', 'POST', signal, body);
      return await currentUser();
    } catch (error) {
      if (signal.aborted && !(error instanceof DesktopError)) return null;
      throw error;
    } finally {
      login = undefined;
    }
  }

  function activeSession() {
    if (!profile || reconnect)
      throw new DesktopError('The chat is unavailable.');
    return lifetime.signal;
  }

  function apiRequest<T>(input: JsonRequest<T>): Promise<T>;
  function apiRequest(input: EmptyRequest): Promise<void>;
  async function apiRequest<T>({
    path,
    method = 'GET',
    body,
    schema,
  }: ApiRequestInput<T>): Promise<T | void> {
    const signal = activeSession();
    const response = await request(path, method, signal, body);
    if (!schema) return;
    const data: unknown = await response.json();
    signal.throwIfAborted();
    return schema.parse(data);
  }

  async function copyText(text: string) {
    activeSession();
    await clipboard.writeText(text);
  }

  async function readBytes(path: string) {
    const signal = activeSession();
    const response = await request(path, 'GET', signal);
    const bytes = await response.arrayBuffer();
    signal.throwIfAborted();
    return { bytes, headers: response.headers, signal };
  }

  async function saveBytes(
    bytes: ArrayBuffer,
    defaultPath: string | undefined,
    signal: AbortSignal,
  ) {
    const { canceled, filePath } = await dialog.showSaveDialog({ defaultPath });
    signal.throwIfAborted();
    if (!canceled)
      await writeFile(filePath, new Uint8Array(bytes)).catch(
        withoutPath('File not saved'),
      );
  }

  const connections = new Map<string, AbortController>();
  const library = createLibraryReads(apiRequest);
  async function watchSource(source: FeedSource | null) {
    const key = source && sourceKeyOf(source);
    const threadId = source?.kind === 'thread' ? source.threadId : null;
    streams.get(key)?.abort();
    const controller = new AbortController();
    streams.set(key, controller);
    const session = activeSession();
    const signal = AbortSignal.any([session, controller.signal]);
    const path =
      key === null
        ? '/api/events'
        : `/api/events?${new URLSearchParams({ watch: key })}`;
    let response: Response;
    try {
      response = await request(path, 'GET', signal);
    } catch (error) {
      if (signal.aborted && !session.aborted) return;
      throw error;
    }
    if (!response.body)
      throw new DesktopError('The chat stream is unavailable.');
    await watchThread(
      response.body,
      signal,
      (event) => {
        // Readiness and deltas belong to one stream. Account events arrive on every stream.
        if (event.type !== 'ready' && event.type !== 'delta') {
          const owner =
            event.type === 'change' &&
            streams.has(`thread:${event.data.threadId}`)
              ? `thread:${event.data.threadId}`
              : [...streams.keys()].find(
                  (source) => source === null || source.startsWith('thread:'),
                );
          if (
            owner !== key &&
            !(owner === undefined && streams.keys().next().value === key)
          )
            return;
          window.send('event', threadId, event);
          return;
        }
        if (source?.kind === 'agent')
          window.send('agentEvent', source.agentId, event);
        else window.send('event', threadId, event);
      },
      disconnected,
      logger.child({ source: key }),
    );
    session.throwIfAborted();
  }
  function unwatchSource(key: string | null) {
    streams.get(key)?.abort();
    streams.delete(key);
  }
  return {
    ...createChatApi(apiRequest),
    async setUnsavedChangesPrompt(prompt) {
      unsavedPrompt = prompt;
    },
    async beginMcpConnect(target) {
      const sessionSignal = activeSession();
      if (connections.has(target.decisionId))
        throw new DesktopError('Connection is already open.');
      const controller = new AbortController();
      connections.set(target.decisionId, controller);
      const signal = AbortSignal.any([sessionSignal, controller.signal]);
      try {
        const result = await connectInBrowser(
          __SERVER_ORIGIN__,
          target,
          signal,
          logger,
        );
        if (signal.aborted) return 'cancelled';
        const owner = BrowserWindow.fromWebContents(window);
        if (owner?.isMinimized()) owner.restore();
        owner?.focus();
        return result;
      } catch (error) {
        if (signal.aborted) return 'cancelled';
        throw error;
      } finally {
        if (connections.get(target.decisionId) === controller)
          connections.delete(target.decisionId);
      }
    },
    async cancelMcpConnect(id) {
      connections.get(id)?.abort();
      connections.delete(id);
    },
    listRecords: library.list,
    async readBriefLearning(deepAgentName) {
      const signal = activeSession();
      const records = await library.list();
      signal.throwIfAborted();
      const match = nameWinner(records, 'deep_agent', deepAgentName);
      if (!match) return false;
      const detail = await library.get(match.id);
      return detail.kind === 'deep_agent' && detail.content.selfLearning;
    },
    copyText,
    async openAnswerLink(href, threadId) {
      const safe = safeHref(href);
      if (!safe || safe.startsWith('#'))
        throw new DesktopError('Invalid link.');
      const base = new URL(threadPath(threadId), __SERVER_ORIGIN__);
      const url = URL.parse(safe, base);
      if (!url || !safeHref(url.href)) throw new DesktopError('Invalid link.');
      const id =
        url.origin === base.origin ? threadIdOf(url.pathname) : undefined;
      if (id !== undefined) {
        const seq = messageSeqOf(url.searchParams);
        return seq === null ? { threadId: id } : { threadId: id, seq };
      }
      await shell.openExternal(url.href);
      return null;
    },
    copyThreadLink(threadId) {
      return copyText(new URL(threadPath(threadId), __SERVER_ORIGIN__).href);
    },
    copyMessageLink(threadId, seq) {
      return copyText(
        new URL(messagePath(threadId, seq), __SERVER_ORIGIN__).href,
      );
    },
    uploadFile({ name, type, bytes }) {
      return apiRequest(fileUpload(new File([bytes], name, { type })));
    },
    async readFileText(id) {
      const signal = activeSession();
      const response = await request(fileContentUrl(id), 'GET', signal);
      const bytes =
        response.body === null
          ? new Uint8Array()
          : await readFilePrefix(response.body, TEXT_PREVIEW_BYTES);
      signal.throwIfAborted();
      return decodeFilePreview(bytes);
    },
    async readFile(id) {
      return (await readBytes(fileContentUrl(id))).bytes;
    },
    async saveFile(id) {
      const { bytes, headers, signal } = await readBytes(fileContentUrl(id));
      const encoded = headers
        .get('content-disposition')
        ?.split("filename*=UTF-8''")[1];
      const defaultPath =
        encoded && decodeURIComponent(encoded).replace(/[<>:"/\\|?*]/g, '_');
      await saveBytes(bytes, defaultPath, signal);
    },
    async exportThread(threadId, title, untitled) {
      const { bytes, signal } = await readBytes(threadExportPath(threadId));
      await saveBytes(bytes, exportFileName(title, untitled), signal);
    },
    async importThread(titleSuffix) {
      const signal = activeSession();
      const choice = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      signal.throwIfAborted();
      if (choice.canceled) return null;
      const path = choice.filePaths[0];
      const blob = await openAsBlob(path, {
        type: 'application/json',
      }).catch(withoutPath('Import file not opened'));
      signal.throwIfAborted();
      const refusal = threadImportSizeRefusal(blob.size);
      if (refusal) {
        logger.info('desktop import refused', {
          bytes: blob.size,
          code: refusal.code,
          userId: profile?.id,
        });
        throw new DesktopError('The export file is too large.', refusal);
      }
      const file = new File([blob], basename(path), { type: blob.type });
      return apiRequest(threadImport(file, titleSuffix));
    },
    currentUser,
    signIn,
    async cancelSignIn() {
      login?.abort();
    },
    async signOut() {
      await request('/api/auth/sign-out', 'POST', activeSession());
      logger.info('desktop signed out', { userId: profile?.id });
      signedOut();
    },
    watch: (threadId) =>
      watchSource(threadId === null ? null : { kind: 'thread', threadId }),
    watchAgent: (agentId) => watchSource({ kind: 'agent', agentId }),
    async unwatchAgent(id) {
      unwatchSource(sourceKeyOf({ kind: 'agent', agentId: id }));
    },
    async unwatch(id) {
      unwatchSource(
        id === null ? null : sourceKeyOf({ kind: 'thread', threadId: id }),
      );
    },
  };
}
