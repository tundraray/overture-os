import { createStore, type StoreApi } from 'zustand/vanilla';

import { describeApiError } from './api-request';
import { createCoalescedRunner } from './coalesced-runner';

type ListIndexState<T> = {
  /** `idle` before the first read; `error` — the last read failed, `records` keeps the list before it. */
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** The records the viewer sees, by id, in the server's order; `null` until a read succeeds. */
  records: ReadonlyMap<string, T> | null;
  /** Ids asked by `refreshMissing` whose extra read has settled: a record still missing then is unavailable. */
  missingChecked: ReadonlySet<string>;
};

/** The live data of a whole list for every screen: one read shared by the list's own screen and by every label of a row. */
export type ListIndex<T> = StoreApi<ListIndexState<T>> & {
  /**
   * Reads the list. Asked while a read is in flight, it gets one more read after that one (shared by every
   * request made meanwhile), so the list it settles with is read after the caller's own change. Never rejects.
   */
  refresh: () => Promise<void>;
  /**
   * Reads the list once more for a record the read list lacks: one made or opened to the viewer after the read.
   * Once per id — a record still missing after that read is unavailable, and asking again reads nothing.
   */
  refreshMissing: (recordId: string) => void;
  /** The row of `recordId`; `null` — the list is read and the record is not in it; `undefined` — not read yet. */
  summaryOf: (recordId: string) => T | null | undefined;
};

export function createListIndex<T extends { id: string }>({
  read,
  label,
  logger,
}: {
  read: () => Promise<T[]>;
  /** Names the list in the log. */
  label: string;
  logger: {
    warn(message: string, fields: Record<string, unknown>): void;
  };
}): ListIndex<T> {
  const store = createStore<ListIndexState<T>>()(() => ({
    status: 'idle',
    records: null,
    missingChecked: new Set(),
  }));

  async function readList(): Promise<void> {
    store.setState({ status: 'loading' });

    try {
      const rows = await read();

      store.setState({
        status: 'ready',
        records: new Map(rows.map((row) => [row.id, row])),
      });
    } catch (error) {
      // The list before the failure stays: a label keeps its last known state.
      logger.warn(`${label}: list read failed`, describeApiError(error));
      store.setState({ status: 'error' });
    }
  }

  // `readList` never rejects, so neither does a request of the runner.
  const reads = createCoalescedRunner(readList, { minIntervalMs: 0 });
  const missingAsked = new Set<string>();

  return Object.assign(store, {
    refresh: (): Promise<void> => reads.request(),
    refreshMissing: (recordId: string): void => {
      if (missingAsked.has(recordId)) return;

      missingAsked.add(recordId);

      void reads.request().then(() =>
        store.setState((state) => ({
          missingChecked: new Set(state.missingChecked).add(recordId),
        })),
      );
    },
    summaryOf: (recordId: string): T | null | undefined => {
      const { records } = store.getState();
      return records === null ? undefined : (records.get(recordId) ?? null);
    },
  });
}
