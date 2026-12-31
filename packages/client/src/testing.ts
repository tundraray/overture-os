import { vi } from 'vitest';

import { type ChipRecord, type LiveEvent } from '@overture-os/contracts';

import { type Pill } from './composer-choices';
import type { Draft } from './draft';
import {
  liveTail,
  settledFeed,
  type FeedMessage,
  type FeedView,
  type OptimisticEntry,
} from './to-feed';

/** `EventSource.readyState` values; the test environment has no `EventSource` to read them from. */
const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 2;

/** One source the store opened: its URL and whether the store has closed it since. */
export type OpenedLiveSource = {
  readonly url: string;
  readonly closed: boolean;
};

/**
 * Which open source a call speaks to: the one at `url` (as `EventSource.url` reads it), or without it the main stream —
 * the one the shell opened first, followed through its reopens — never the beside conversation's.
 */
export type SourceChoice = { url?: string };

export type TestLiveSource = {
  /** What `new EventSource(url)` answers with; the shell's both streams open through it. */
  open: (url: string) => EventTarget;
  /** Every source opened so far, oldest first. */
  opened: readonly OpenedLiveSource[];
  /** The chosen source while it is open. */
  current: (choice?: SourceChoice) => OpenedLiveSource | undefined;
  /**
   * The most sources left unclosed at once so far (Invariant 1: at most one). Counted at every open,
   * the only moment the number can grow.
   */
  mostOpenAtOnce: () => number;
  /** Delivers one `/api/events` frame to the chosen source, as the server sends it (`data` is JSON). */
  emit: <T extends LiveEvent['type']>(
    type: T,
    data: Extract<LiveEvent, { type: T }>['data'],
    choice?: SourceChoice,
  ) => void;
  /** Fires `error` on the chosen source; `closed: true` leaves it CLOSED (it never comes back by itself). */
  fail: (options?: SourceChoice & { closed?: boolean }) => void;
};

class TestEventSource extends EventTarget {
  readyState = CONNECTING;
  closed = false;
  readonly url: string;

  /**
   * Resolves the URL against the page address, as `EventSource.url` does. `stream` is the live store it belongs to;
   * `onClose` tells the factory, which hands the stream on to the source opened right after.
   */
  constructor(
    url: string,
    readonly stream: number,
    private readonly onClose: (source: TestEventSource) => void,
  ) {
    super();
    this.url = new URL(url, location.href).href;
  }

  close(): void {
    this.closed = true;
    this.readyState = CLOSED;
    this.onClose(this);
  }
}

/** The stream of the shell's first source: the main one, opened when the shell mounts. */
const MAIN_STREAM = 0;

/**
 * Stands in for the global `EventSource`, which a test environment does not have, until the test's globals are
 * restored: it records what the live stores open and lets the test push the frames the server would send. Each frame is delivered inside `around`: a test that
 * draws the stores wraps it for its renderer.
 */
export function createTestLiveSource(
  around: (deliver: () => void) => void = (deliver) => deliver(),
): TestLiveSource {
  const sources: TestEventSource[] = [];
  let mostOpen = 0;
  let streams = 0;
  // A live store closes its source right before it opens the next one (live-store.ts, `open`): the source opened
  // right after a close belongs to the closed source's stream.
  let justClosed: TestEventSource | null = null;

  const current = ({ url }: SourceChoice = {}): TestEventSource | undefined =>
    sources.findLast(
      (source) =>
        !source.closed &&
        (url === undefined
          ? source.stream === MAIN_STREAM
          : source.url === url),
    );

  const requireCurrent = (
    action: string,
    choice?: SourceChoice,
  ): TestEventSource => {
    const source = current(choice);
    if (source === undefined) {
      throw new Error(`test live source: no open source to ${action}`);
    }

    return source;
  };

  const testSource: TestLiveSource = {
    open: (url) => {
      const stream = justClosed?.stream ?? streams++;
      justClosed = null;

      const source = new TestEventSource(url, stream, (closed) => {
        justClosed = closed;
      });

      sources.push(source);

      mostOpen = Math.max(
        mostOpen,
        sources.filter((opened) => !opened.closed).length,
      );

      return source;
    },
    mostOpenAtOnce: () => mostOpen,
    get opened() {
      return sources.map(({ url, closed }) => ({ url, closed }));
    },
    current: (choice) => {
      const source = current(choice);
      return source === undefined
        ? undefined
        : { url: source.url, closed: source.closed };
    },
    emit: (type, data, choice) => {
      const source = requireCurrent(`emit «${type}»`, choice);

      around(() => {
        source.readyState = OPEN;

        source.dispatchEvent(
          new MessageEvent(type, { data: JSON.stringify(data) }),
        );
      });
    },
    fail: ({ closed = false, url } = {}) => {
      const source = requireCurrent('fail', { url });

      around(() => {
        source.readyState = closed ? CLOSED : CONNECTING;
        source.dispatchEvent(new Event('error'));
      });
    },
  };

  vi.stubGlobal('EventSource', function (url: string) {
    return testSource.open(url);
  });

  return testSource;
}

/** An announcer that says nothing, for a live store whose phrases the test does not check. */
export const silentAnnouncer = { getState: () => ({ announce: () => {} }) };

/** The whole feed of a view in one list, without measured reasoning times. */
export function feedMessages(
  view: FeedView,
  draft: Draft | null = null,
  optimistic: readonly OptimisticEntry[] = [],
): FeedMessage[] {
  const settled = settledFeed(view, new Map());
  return [...settled.messages, ...liveTail(settled, draft, optimistic)];
}

export const LOGS_CHIP: ChipRecord = {
  id: '7f3c1a52-4b8e-4c1d-9a0e-2d6b5f8e1c40',
  kind: 'agent',
  name: 'Log review',
};

export const OUTAGE_PILL: Pill = {
  ref: { kind: 'conversation', id: '9c1e7b40-2f5a-4d8e-a3b6-1e0f4c7d2a95' },
  title: 'Payment outage',
};

/** A draft with only the answer's text, as a text part at offset 0 makes it. */
export const answerDraft = (text: string): Draft => ({
  text,
  reasoning: '',
  generationId: 'generation-1',
  textAt: 0,
  reasoningAt: null,
  calls: [],
});

/** A draft with only tool calls being written: `[callId, tool, args]`, each started at 5. */
export const callDraft = (
  ...calls: readonly [callId: string, tool: string, args: string][]
): Draft => ({
  text: '',
  reasoning: '',
  generationId: 'generation-1',
  textAt: null,
  reasoningAt: null,
  calls: calls.map(([callId, tool, args]) => ({ callId, tool, args, at: 5 })),
});

/** Local wall-clock time in the test zone (Europe/Berlin, set in vitest.config.ts). */
export function localDate(
  year: number,
  month: number,
  day: number,
  hours = 12,
  minutes = 0,
): Date {
  return new Date(year, month - 1, day, hours, minutes);
}
