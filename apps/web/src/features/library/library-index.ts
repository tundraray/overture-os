import type { RecordSummary } from '@overture-os/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { describeApiError } from '@/lib/api/api-request';
import { createCoalescedRunner } from '@/lib/live/coalesced-runner';
import type { logger as appLogger } from '@/lib/logger';

export type LibraryIndexStatus = 'idle' | 'loading' | 'ready' | 'error';

export type LibraryIndexState = {
  /** `idle` before the first read; `error` — the last read failed, `records` keeps the list before it. */
  status: LibraryIndexStatus;
  /** The records the viewer sees, by id; `null` until a read succeeds. */
  records: ReadonlyMap<string, RecordSummary> | null;
  /** Ids asked by `refreshMissing` whose extra read has settled: a record still missing then is unavailable. */
  missingChecked: ReadonlySet<string>;
};

/**
 * The live data of library records for every screen (design-web.md, KD-2): one `GET /api/library`
 * shared by the library, the run labels, the cards and the editors.
 */
export type LibraryIndex = StoreApi<LibraryIndexState> & {
  /**
   * Reads the list. Asked while a read is in flight, it gets one more read after that one (shared by every
   * request made meanwhile), so the list it settles with is read after the caller's own change. Never rejects.
   */
  refresh: () => Promise<void>;
  /**
   * Reads the list once more for a record the read list lacks: one made after the read (a chat creating an agent).
   * Once per id — a record still missing after that read is unavailable, and asking again reads nothing.
   */
  refreshMissing: (recordId: string) => void;
  /** The row of `recordId`; `null` — the list is read and the record is not in it; `undefined` — not read yet. */
  summaryOf: (recordId: string) => RecordSummary | null | undefined;
};

export type CreateLibraryIndexInput = {
  read: () => Promise<RecordSummary[]>;
  logger: Pick<typeof appLogger, 'warn'>;
};

export function createLibraryIndex({
  read,
  logger,
}: CreateLibraryIndexInput): LibraryIndex {
  const store = createStore<LibraryIndexState>()(() => ({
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
      // The list before the failure stays: a label keeps its last known state (Flow 3, Failure handling).
      logger.warn('library: list read failed', describeApiError(error));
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
    summaryOf: (recordId: string): RecordSummary | null | undefined => {
      const { records } = store.getState();
      return records === null ? undefined : (records.get(recordId) ?? null);
    },
  });
}
