import type { LiveEvent } from '@overture-os/contracts';
import { act } from '@testing-library/react';
import type { LiveEventSource, OpenEventSource } from '@/lib/live/live-store';

/** `EventSource.readyState` values; jsdom has no `EventSource` to read them from. */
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
 * the one the shell opened first, followed through its reopens — never the beside conversation's (design-beside.md,
 * KD-3).
 */
export type SourceChoice = { url?: string };

export type TestLiveSource = {
  /** Passed to `ChatShell` in place of `new EventSource(url)`; the shell's both streams open through it. */
  open: OpenEventSource;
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

class TestEventSource extends EventTarget implements LiveEventSource {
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
 * The event source injected into `LiveStore` (jsdom has no `EventSource`): it records what the store
 * opens and lets the test push the frames the server would send. Frames go through `act`, because
 * the stores they reach re-render the shell.
 */
export function createTestLiveSource(): TestLiveSource {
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
    if (source === undefined)
      throw new Error(`test live source: no open source to ${action}`);
    return source;
  };

  return {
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
      act(() => {
        source.readyState = OPEN;
        source.dispatchEvent(
          new MessageEvent(type, { data: JSON.stringify(data) }),
        );
      });
    },
    fail: ({ closed = false, url } = {}) => {
      const source = requireCurrent('fail', { url });
      act(() => {
        source.readyState = closed ? CLOSED : CONNECTING;
        source.dispatchEvent(new Event('error'));
      });
    },
  };
}
