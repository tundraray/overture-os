import { vi } from 'vitest';

import {
  createLogger,
  type Logger,
  type LogRecord,
  type LogSink,
} from './logger';

export type { LogRecord };

export interface MemorySink extends LogSink {
  readonly records: LogRecord[];
}

/** Keeps processed records in memory for tests. */
export function memorySink(): MemorySink {
  const records: LogRecord[] = [];
  return {
    records,
    write(record) {
      records.push(record);
    },
  };
}

/** A logger that writes nowhere. */
export const silentLogger: Logger = createLogger({
  sinks: [],
  minLevel: 'error',
});

/** A logger whose calls a test reads; its children are the logger itself. */
export function spyLogger() {
  const logger = {
    debug: vi.fn<Logger['debug']>(),
    info: vi.fn<Logger['info']>(),
    warn: vi.fn<Logger['warn']>(),
    error: vi.fn<Logger['error']>(),
    child: (): Logger => logger,
  };

  return logger;
}

/** The nearest-rank percentile `fraction` (0.5, 0.95); `NaN` of no values. */
export function percentile(
  values: readonly number[],
  fraction: number,
): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * fraction) - 1] ?? Number.NaN;
}
