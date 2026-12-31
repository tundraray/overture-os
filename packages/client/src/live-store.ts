import { createStore, type StoreApi } from 'zustand/vanilla';

import {
  LiveEventSchema,
  type LiveChangeKind,
  type LiveEvent,
  type Notice,
} from '@overture-os/contracts';

import { apiRequest, describeApiError, isApiRequestError } from './api-request';
import type { TabRelay } from './tab-relay';

/** What the stream watches: the open conversation or the sub-agent of the open tab. */
export type LiveTarget = `thread:${string}` | `agent:${string}`;

export type LiveConnection = 'connecting' | 'open' | 'lost';

/** The part of `EventSource` the store uses; a test passes its own source. */
export type LiveEventSource = {
  readonly readyState: number;
  addEventListener: (type: string, listener: (event: Event) => void) => void;
  close: () => void;
};

/** Opens the stream; jsdom has no `EventSource`, so the function is injected. */
export type OpenEventSource = (url: string) => LiveEventSource;

export type LiveDelta = Extract<LiveEvent, { type: 'delta' }>['data'];
export type LiveChange = Extract<LiveEvent, { type: 'change' }>['data'];
export type LiveAttention = Extract<LiveEvent, { type: 'attention' }>['data'];

/**
 * Which changes reach a subscriber: one of `kinds`, of the conversation
 * `threadId` when given; `agentId` narrows `entries` — the only kind that names an agent — to that agent.
 */
export type LiveChangeFilter = {
  kinds: readonly LiveChangeKind[];
  threadId?: string;
  agentId?: string;
};

export type LiveState = {
  connection: LiveConnection;
  target: LiveTarget | null;
};

export type LiveStore = StoreApi<LiveState> & {
  /**
   * Follows the screen. The same target keeps the stream (resolves at once while `open`); another
   * target closes the stream and opens a new one. Resolves on the first `ready` or after 1 s; in a hidden tab that
   * keeps no stream, at once.
   */
  watch: (target: LiveTarget | null) => Promise<void>;
  /** Closes the stream and all timers; the next `watch` opens the stream again (StrictMode remount). */
  dispose: () => void;
  /** Every subscriber's `ready`: the stream opened, or a `change` came that the web does not understand. */
  onReady: (listener: () => void) => () => void;
  /** The `change` frames that match `filter`. */
  onChange: (
    filter: LiveChangeFilter,
    listener: (change: LiveChange) => void,
  ) => () => void;
  onAttention: (listener: (attention: LiveAttention) => void) => () => void;
  onNotice: (listener: (notice: Notice) => void) => () => void;
  /** A task of the user was created, changed, renamed or deleted. */
  onTasks: (listener: () => void) => () => void;
  onDelta: (listener: (delta: LiveDelta) => void) => () => void;
};

type LiveLogger = {
  warn(message: string, fields: Record<string, unknown>): void;
};

/** The application's announcer, as far as the stream speaks through it: its loss and its return. */
type ConnectionAnnouncer = {
  getState(): {
    announce(
      key: 'announce.connectionLost' | 'announce.connectionRestored',
    ): void;
  };
};

/** `EventSource.CLOSED`, spelled out: the constant is absent where `EventSource` is. */
const READY_STATE_CLOSED = 2;
/** Reopen delay after the source closed itself — the server's `retry` hint. */
const REOPEN_DELAY_MS = 2000;
/** How long a hidden tab keeps its stream: an answer to a message just sent starts within it. */
export const HIDDEN_CLOSE_DELAY_MS = 5000;
/** The longest `watch` waits for `ready`. */
const READY_WAIT_MS = 1000;

const LIVE_EVENT_TYPES: readonly LiveEvent['type'][] = [
  'ready',
  'change',
  'attention',
  'notice',
  'tasks',
  'delta',
  'ping',
];

function matches(filter: LiveChangeFilter, change: LiveChange): boolean {
  if (!filter.kinds.includes(change.kind)) return false;
  if (filter.threadId !== undefined && filter.threadId !== change.threadId) {
    return false;
  }

  return (
    change.kind !== 'entries' ||
    filter.agentId === undefined ||
    filter.agentId === change.agentId
  );
}

const defaultOpenEventSource: OpenEventSource = (url) =>
  new EventSource(url, { withCredentials: true });

function eventsUrl(target: LiveTarget | null): string {
  const base = '/api/events';
  return target === null ? base : `${base}?watch=${encodeURIComponent(target)}`;
}

/**
 * A closed stream shows no status code, so `GET /api/auth/me` tells whether the session is gone
 * (C3 web). A 401 has already reached the unauthorized handler, which
 * leaves the page; any other answer keeps reconnecting as before.
 */
async function sessionAlive(logger: LiveLogger): Promise<boolean> {
  try {
    await apiRequest({ path: '/api/auth/me' });
    return true;
  } catch (error) {
    if (isApiRequestError(error) && error.status === 401) return false;

    logger.warn(
      'live session probe failed; reopening',
      describeApiError(error),
    );

    return true;
  }
}

function frameData(event: Event): unknown {
  return 'data' in event ? event.data : undefined;
}

function subscribe<T>(listeners: Set<T>, listener: T): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/**
 * A live stream of the tab. At most one source is open at any moment: every open closes the previous source first.
 * A tab hidden for a few seconds closes its source, because a browser opens at most six HTTP/1.1 connections to a host, and opens it
 * again when it becomes visible: the server's `ready` then makes every screen part reread itself. Two hidden tabs
 * keep it: the one that leads the `relay`, whose frames the other hidden tabs hear, and the one whose watched
 * agent is answering, because the parts of an answer are not sent again.
 */
export function createLiveStore({
  openEventSource = defaultOpenEventSource,
  announcer,
  logger,
  relay,
  isAnswering,
}: {
  openEventSource?: OpenEventSource;
  announcer: ConnectionAnnouncer;
  logger: LiveLogger;
  /** Shares the main stream with the user's hidden tabs; the stream of a conversation beside has none. */
  relay?: TabRelay;
  /** Whether the watched agent — a conversation's root or a sub-agent — is answering now. */
  isAnswering?: (target: LiveTarget | null) => boolean;
}): LiveStore {
  const state = createStore<LiveState>()(() => ({
    connection: 'connecting',
    target: null,
  }));

  const readyListeners = new Set<() => void>();

  const changeListeners = new Set<{
    filter: LiveChangeFilter;
    listener: (change: LiveChange) => void;
  }>();

  const attentionListeners = new Set<(attention: LiveAttention) => void>();
  const noticeListeners = new Set<(notice: Notice) => void>();
  const tasksListeners = new Set<() => void>();
  const deltaListeners = new Set<(delta: LiveDelta) => void>();

  let source: LiveEventSource | null = null;
  let reopenTimer: ReturnType<typeof setTimeout> | null = null;
  /** The session probe in flight after the source closed; a newer open or `dispose` drops its answer. */
  let probe: object | null = null;
  /** Runs while the tab is hidden but still keeps its stream (`HIDDEN_CLOSE_DELAY_MS`). */
  let hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  /** The store follows the tab's visibility: from the first `watch` until `dispose`. */
  let following = false;

  const readyWaiters = new Set<{
    resolve: () => void;
    timer: ReturnType<typeof setTimeout>;
  }>();

  function closeSource(): void {
    if (reopenTimer !== null) clearTimeout(reopenTimer);

    reopenTimer = null;
    probe = null;
    source?.close();
    source = null;
  }

  function settleWaiters(): void {
    for (const waiter of readyWaiters) {
      clearTimeout(waiter.timer);
      waiter.resolve();
    }

    readyWaiters.clear();
  }

  function waitForReady(): Promise<void> {
    return new Promise<void>((resolve) => {
      const waiter = {
        resolve,
        timer: setTimeout(() => {
          readyWaiters.delete(waiter);
          resolve();
        }, READY_WAIT_MS),
      };

      readyWaiters.add(waiter);
    });
  }

  function dispatchReady(): void {
    for (const listener of readyListeners) listener();
  }

  function handleReady(): void {
    const wasLost = state.getState().connection === 'lost';
    state.setState({ connection: 'open' });
    if (wasLost) announcer.getState().announce('announce.connectionRestored');

    settleWaiters();
    dispatchReady();
  }

  /**
   * A `change` the web does not understand — a kind it does not know, or a body it cannot read — goes to everyone
   * as `ready`: every screen part already rereads itself on `ready`.
   */
  function dropFrame(type: LiveEvent['type'], reason: string): void {
    if (type !== 'change') {
      logger.warn(`live frame dropped: ${reason}`, { eventType: type });
      return;
    }

    logger.warn(`live change not understood (${reason}): rereading as ready`, {
      eventType: type,
    });

    dispatchReady();
  }

  function handleFrame(type: LiveEvent['type'], raw: unknown): void {
    let data: unknown;

    try {
      data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      dropFrame(type, 'not JSON');
      return;
    }

    const parsed = LiveEventSchema.safeParse({ type, data });
    if (!parsed.success) {
      dropFrame(type, 'schema mismatch');
      return;
    }

    const frame = parsed.data;

    switch (frame.type) {
      case 'ready':
        handleReady();
        break;
      case 'change':
        for (const { filter, listener } of changeListeners) {
          if (matches(filter, frame.data)) listener(frame.data);
        }

        break;
      case 'attention':
        for (const listener of attentionListeners) listener(frame.data);
        break;
      case 'notice':
        for (const listener of noticeListeners) listener(frame.data);
        break;
      case 'tasks':
        for (const listener of tasksListeners) listener();
        break;
      case 'delta':
        for (const listener of deltaListeners) listener(frame.data);
        break;
      case 'ping':
        break;
    }
  }

  function handleError(failed: LiveEventSource): void {
    if (state.getState().connection !== 'lost') {
      state.setState({ connection: 'lost' });
      announcer.getState().announce('announce.connectionLost');
    }
    // A CONNECTING source retries by itself; a CLOSED one never comes back, so the store reopens it
    // once the session is known to be alive.
    if (failed.readyState === READY_STATE_CLOSED) {
      closeSource();
      const current = {};
      probe = current;

      void sessionAlive(logger).then((alive) => {
        if (probe !== current) return;

        probe = null;
        if (alive) scheduleReopen();
      });
    }
  }

  function scheduleReopen(): void {
    reopenTimer = setTimeout(() => {
      reopenTimer = null;
      open();
    }, REOPEN_DELAY_MS);
  }

  function open(): void {
    closeSource();

    // While `lost`, the bar stays until `ready`; otherwise a new stream is just connecting.
    if (state.getState().connection !== 'lost') {
      state.setState({ connection: 'connecting' });
    }

    const opened = openEventSource(eventsUrl(state.getState().target));
    source = opened;

    // Events of a source closed meanwhile are stale; only the current source speaks.
    for (const type of LIVE_EVENT_TYPES) {
      opened.addEventListener(type, (event) => {
        if (source !== opened) return;

        const data = frameData(event);
        if (type !== 'delta' && type !== 'ping') relay?.post({ type, data });

        handleFrame(type, data);
        // The answer that kept a hidden tab's stream may have ended.
        if (following) followScreen();
      });
    }

    opened.addEventListener('error', () => {
      if (source === opened) handleError(opened);
    });
  }

  const isAlive = (): boolean =>
    source !== null || reopenTimer !== null || probe !== null;

  const needsSource = (): boolean =>
    document.visibilityState !== 'hidden' ||
    hiddenTimer !== null ||
    relay?.leads() === true ||
    isAnswering?.(state.getState().target) === true;

  /** Opens or closes the source as the tab needs it now. */
  function followScreen(): void {
    if (needsSource() === isAlive()) return;
    if (isAlive()) {
      closeSource();
      settleWaiters();
    } else {
      open();
    }
  }

  function clearHiddenTimer(): void {
    if (hiddenTimer !== null) clearTimeout(hiddenTimer);

    hiddenTimer = null;
  }

  function handleVisibility(): void {
    clearHiddenTimer();

    if (document.visibilityState === 'hidden') {
      hiddenTimer = setTimeout(() => {
        hiddenTimer = null;
        followScreen();
      }, HIDDEN_CLOSE_DELAY_MS);
    } else {
      followScreen();
    }
  }

  function startFollowing(): void {
    if (following) return;

    following = true;
    document.addEventListener('visibilitychange', handleVisibility);

    relay?.start({
      onLead: followScreen,
      onFrame: ({ type, data }) => {
        // A tab with its own source has already heard it.
        if (!isAlive()) handleFrame(type, data);
      },
    });
  }

  return Object.assign(state, {
    watch: (target: LiveTarget | null): Promise<void> => {
      startFollowing();
      const current = state.getState();
      if (isAlive() && current.target === target) {
        return current.connection === 'open'
          ? Promise.resolve()
          : waitForReady();
      }

      state.setState({ target });

      if (!needsSource()) {
        closeSource();
        return Promise.resolve();
      }

      const ready = waitForReady();
      open();
      return ready;
    },
    dispose: (): void => {
      following = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      clearHiddenTimer();
      relay?.stop();
      closeSource();
      settleWaiters();
    },
    onReady: (listener: () => void) => subscribe(readyListeners, listener),
    onChange: (
      filter: LiveChangeFilter,
      listener: (change: LiveChange) => void,
    ) => subscribe(changeListeners, { filter, listener }),
    onAttention: (listener: (attention: LiveAttention) => void) =>
      subscribe(attentionListeners, listener),
    onNotice: (listener: (notice: Notice) => void) =>
      subscribe(noticeListeners, listener),
    onTasks: (listener: () => void) => subscribe(tasksListeners, listener),
    onDelta: (listener: (delta: LiveDelta) => void) =>
      subscribe(deltaListeners, listener),
  });
}
