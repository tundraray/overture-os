import type { Logger, LogFields } from '@overture-os/common';

/** How a family of operations words its records: `<prefix><operation> <word>`. */
export interface LogScheme {
  /** Put before the operation in each message: `agents.` for the agents' operations. */
  readonly prefix: string;
  /** The word of the success record: `answered` or `done`. */
  readonly doneWord: string;
  /** The success fields after the call's own, built from what the call's `describe` gave. */
  readonly doneFields: (described: LogFields) => LogFields;
  /** The fields of a `refused` warning for an expected error; `undefined` — the error is a failure. */
  readonly refusedFields?: (error: unknown) => LogFields | undefined;
  /** The level of the `failed` record. */
  readonly failedLevel: 'warn' | 'error';
  /** The failure fields after the call's own. */
  readonly failedFields: LogFields;
}

/**
 * Runs operations with one log record of each one's end, worded by `scheme`: the outcome, what `describe` gives,
 * the duration and, for a failure, the error, which is rethrown.
 */
export function createLogged(logger: Logger, scheme: LogScheme) {
  return async function logged<T>(
    operation: string,
    fields: LogFields,
    work: () => Promise<T>,
    describe: (result: T) => LogFields = () => ({}),
    /** The level of the success record: `debug` for an operation called on every runtime event. */
    level: 'info' | 'debug' = 'info',
  ): Promise<T> {
    const name = `${scheme.prefix}${operation}`;
    const startedAt = performance.now();
    const durationMs = () => Math.round(performance.now() - startedAt);
    try {
      const result = await work();
      logger[level](`${name} ${scheme.doneWord}`, {
        ...fields,
        ...scheme.doneFields(describe(result)),
        durationMs: durationMs(),
      });
      return result;
    } catch (error) {
      const refused = scheme.refusedFields?.(error);
      if (refused === undefined) {
        logger[scheme.failedLevel](`${name} failed`, {
          ...fields,
          ...scheme.failedFields,
          durationMs: durationMs(),
          error,
        });
      } else {
        logger.warn(`${name} refused`, {
          ...fields,
          ...refused,
          durationMs: durationMs(),
        });
      }
      throw error;
    }
  };
}
