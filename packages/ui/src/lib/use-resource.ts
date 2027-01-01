'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { describeApiError } from '@overture-os/client';

import { isNotFound } from './admin-errors';
import { useLogger } from './app-platform';

export type ResourceStatus = 'loading' | 'ready' | 'error';

export type Resource<T> = {
  status: ResourceStatus;
  data: T | undefined;
  /**
   * The last read's original error (an `ApiRequestError` from `adminApi`), so a screen can tell `not_found` apart. With
   * status `ready` it is a failed `reload`: `data` is what the read before it brought.
   */
  error: unknown;
  /** Reads again; data already on screen stays until a new read replaces it or answers 404. */
  reload: () => void;
};

export type Page<T> = {
  items: T[];
  nextCursor: string | null;
  /** How many items every page together holds, where the list tells it. */
  total?: number;
};

export type PagedResource<T> = {
  status: ResourceStatus;
  items: T[];
  nextCursor: string | null;
  /** As the first page told it. */
  total?: number;
  error: unknown;
  reload: () => void;
  /** Reads the page after `nextCursor`; a failure keeps the loaded rows and sets `loadMoreError`. */
  loadMore: () => void;
  loadingMore: boolean;
  loadMoreError: unknown;
  /** A page after the first is on screen; a `reload` would drop it back to the first page. */
  loadedMore: boolean;
};

type Outcome<R> = { ok: true; value: R } | { ok: false; error: unknown };

/** The latest `value` for callbacks that must not restart effects when the caller passes a new closure. */
function useLatest<V>(value: V) {
  const ref = useRef(value);

  useLayoutEffect(() => {
    ref.current = value;
  });

  return ref;
}

/**
 * Runs reads so that only the newest one reaches the screen, and only while it is mounted. `apiRequest`
 * takes no signal, so a superseded request still completes; its answer is dropped here. Every failed
 * read that still counts is logged once, here: `{label}: read failed`, or a warning for a 404.
 */
function useLatestRead(label: string) {
  const logger = useLogger();
  const generation = useRef(0);

  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );

  return useCallback(
    <R>(read: () => Promise<R>, apply: (outcome: Outcome<R>) => void): void => {
      generation.current += 1;
      const mine = generation.current;

      read().then(
        (value) => {
          if (mine === generation.current) apply({ ok: true, value });
        },
        (error: unknown) => {
          // A superseded read is dropped unlogged: the newest one speaks for the screen.
          if (mine !== generation.current) return;
          // A 404 is an answer the screen shows as "no longer exists", not a failure.
          if (isNotFound(error)) {
            logger.warn(
              `${label}: read found nothing`,
              describeApiError(error),
            );
          } else {
            logger.error(`${label}: read failed`, describeApiError(error));
          }

          apply({ ok: false, error });
        },
      );
    },
    [label, logger],
  );
}

type Snapshot<S> = S & { key: string; status: ResourceStatus; error: unknown };

/** A failed re-read of what is on screen keeps it; a 404 takes it away: it no longer exists. */
const staysOnScreen = (
  shown: Snapshot<unknown>,
  readKey: string,
  error: unknown,
): boolean =>
  shown.key === readKey && shown.status === 'ready' && !isNotFound(error);

/**
 * A screen's data read on open and on `key` change, read again after a change.
 * `label` names the screen's area in the log of a failed read (`library` for the library screens).
 */
export function useResource<T>(
  load: () => Promise<T>,
  key: string,
  label: string,
): Resource<T> {
  const loadRef = useLatest(load);
  const run = useLatestRead(label);

  const [snapshot, setSnapshot] = useState<Snapshot<{ data: T | undefined }>>({
    key,
    status: 'loading',
    data: undefined,
    error: undefined,
  });

  const read = useCallback(
    (readKey: string) =>
      run(
        () => loadRef.current(),
        (outcome) =>
          setSnapshot((previous) => {
            if (outcome.ok) {
              return {
                key: readKey,
                status: 'ready',
                data: outcome.value,
                error: undefined,
              };
            }

            const { error } = outcome;
            return staysOnScreen(previous, readKey, error)
              ? { ...previous, error }
              : { key: readKey, status: 'error', data: undefined, error };
          }),
      ),
    [run, loadRef],
  );

  useEffect(() => read(key), [key, read]);

  const reload = useCallback(() => {
    setSnapshot((previous) =>
      previous.key === key && previous.status === 'ready'
        ? previous
        : { key, status: 'loading', data: undefined, error: undefined },
    );

    read(key);
  }, [key, read]);

  // A snapshot of the previous key is never shown: the new key is loading until its own answer arrives.
  const current =
    snapshot.key === key
      ? snapshot
      : { status: 'loading' as const, data: undefined, error: undefined };

  return {
    status: current.status,
    data: current.data,
    error: current.error,
    reload,
  };
}

type PageState<T> = {
  items: T[];
  nextCursor: string | null;
  total?: number;
  loadingMore: boolean;
  loadMoreError: unknown;
  loadedMore: boolean;
  /** A `reload` is running: "Show more" waits, its page would be appended to rows about to be replaced. */
  reloading: boolean;
};

const emptyPages = {
  items: [],
  nextCursor: null,
  loadingMore: false,
  loadMoreError: undefined,
  loadedMore: false,
  reloading: false,
};

/**
 * `useResource` for a cursor list: the first page on open and on `key` change, later pages by `loadMore`.
 * `label` names the screen's area in the log of a failed read, as in `useResource`.
 */
export function usePagedResource<T>(
  loadPage: (cursor: string | null) => Promise<Page<T>>,
  key: string,
  label: string,
): PagedResource<T> {
  const loadPageRef = useLatest(loadPage);
  const run = useLatestRead(label);

  const [snapshot, setSnapshot] = useState<Snapshot<PageState<T>>>({
    key,
    status: 'loading',
    error: undefined,
    ...emptyPages,
  });

  const readFirst = useCallback(
    (readKey: string) =>
      run(
        () => loadPageRef.current(null),
        (outcome) =>
          setSnapshot((previous) => {
            if (outcome.ok) {
              return {
                key: readKey,
                status: 'ready',
                error: undefined,
                ...emptyPages,
                ...outcome.value,
              };
            }

            const { error } = outcome;
            // The re-read also dropped a "Show more" still running, so neither is under way any more.
            return staysOnScreen(previous, readKey, error)
              ? { ...previous, error, reloading: false, loadingMore: false }
              : { key: readKey, status: 'error', error, ...emptyPages };
          }),
      ),
    [run, loadPageRef],
  );

  useEffect(() => readFirst(key), [key, readFirst]);

  const reload = useCallback(() => {
    setSnapshot((previous) =>
      previous.key === key && previous.status === 'ready'
        ? { ...previous, reloading: true }
        : { key, status: 'loading', error: undefined, ...emptyPages },
    );

    readFirst(key);
  }, [key, readFirst]);

  const current =
    snapshot.key === key
      ? snapshot
      : { status: 'loading' as const, error: undefined, ...emptyPages };

  const { nextCursor, loadingMore, reloading } = current;

  const canLoadMore =
    current.status === 'ready' &&
    nextCursor !== null &&
    !loadingMore &&
    !reloading;

  const loadMore = useCallback(() => {
    if (!canLoadMore || nextCursor === null) return;

    setSnapshot((previous) => ({
      ...previous,
      loadingMore: true,
      loadMoreError: undefined,
    }));

    run(
      () => loadPageRef.current(nextCursor),
      (outcome) =>
        setSnapshot((previous) =>
          outcome.ok
            ? {
                ...previous,
                items: [...previous.items, ...outcome.value.items],
                nextCursor: outcome.value.nextCursor,
                loadingMore: false,
                loadedMore: true,
              }
            : { ...previous, loadingMore: false, loadMoreError: outcome.error },
        ),
    );
  }, [canLoadMore, nextCursor, run, loadPageRef]);

  return {
    status: current.status,
    items: current.items,
    nextCursor,
    total: 'total' in current ? current.total : undefined,
    error: current.error,
    reload,
    loadMore,
    loadingMore,
    loadMoreError: current.loadMoreError,
    loadedMore: current.loadedMore,
  };
}
