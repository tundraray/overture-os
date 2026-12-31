import type { Logger } from '@overture-os/common';

/** One pass over rows whose term has come: the batch read from the database and what to do with a row of it. */
interface DueRowsPass<Row> {
  /** The due rows, the earliest first, at most `limit` of them. */
  readonly due: readonly Row[];
  readonly limit: number;
  /** Handles one row in its own transaction; a throw leaves the row due, and the next pass takes it again. */
  readonly claim: (row: Row) => Promise<unknown>;
  /** What names a row in the log. */
  readonly fieldsOf: (row: Row) => Record<string, unknown>;
  readonly logger: Logger;
  /** The log messages of the finished pass and of a failed row. */
  readonly messages: { readonly pass: string; readonly failed: string };
}

/**
 * Claims each due row on its own, so a failure of one is logged and leaves the rest. `true` — the batch was full and
 * some claim went through, so the next pass runs at once; a batch whose every claim failed waits the period instead
 * of spinning.
 */
export async function passDueRows<Row>({
  due,
  limit,
  claim,
  fieldsOf,
  logger,
  messages,
}: DueRowsPass<Row>): Promise<boolean> {
  const startedAt = Date.now();
  let failed = 0;

  for (const row of due) {
    const claimStartedAt = Date.now();

    try {
      await claim(row);
    } catch (error) {
      failed += 1;

      logger.error(messages.failed, {
        ...fieldsOf(row),
        durationMs: Date.now() - claimStartedAt,
        error,
      });
    }
  }

  const more = due.length === limit && failed < due.length;

  logger.info(messages.pass, {
    due: due.length,
    failed,
    more,
    durationMs: Date.now() - startedAt,
  });

  return more;
}
