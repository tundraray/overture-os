import type { SettingsKey } from '@overture-os/contracts';
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { settings } from '../schema';
import { storableJson } from '../schema/helpers';

/** The row of a settings key; `value` is parsed by the key's schema in the service that reads it. */
export interface SettingsRow {
  readonly key: SettingsKey;
  readonly value: unknown;
  /** Null while the defaults of the migration stand. */
  readonly updatedAt: Date | null;
  readonly updatedBy: string | null;
}

/** An administrator's write of a key. */
export interface SettingsWrite {
  readonly key: SettingsKey;
  readonly value: unknown;
  readonly actorId: string;
}

/** A write that happens only while the key still holds the value read before it. */
export interface SettingsReplace {
  readonly key: SettingsKey;
  readonly expected: unknown;
  readonly value: unknown;
}

const rowColumns = {
  key: settings.key,
  value: settings.value,
  updatedAt: settings.updatedAt,
  updatedBy: settings.updatedBy,
};

/**
 * Drizzle queries of `settings` (data-model design-schema.md KD-3). The migration creates the row of every key,
 * so a missing row is a fault.
 */
export class SettingsRepository {
  constructor(private readonly db: Db) {}

  async read(key: SettingsKey): Promise<SettingsRow> {
    const [row] = await this.db.client
      .select(rowColumns)
      .from(settings)
      .where(eq(settings.key, key));
    if (row === undefined) throw new Error(`settings row ${key} is missing`);
    return { ...row, key };
  }

  /**
   * Writes the key's row without changing it and returns it fresh: the first write of a claim, so claims of one
   * key go one after the other (the nightly review's claim of `nightly_review_state`, daily-learning KD-1).
   */
  async hold(key: SettingsKey): Promise<SettingsRow> {
    const [row] = await this.db.client
      .update(settings)
      .set({ key: sql`${settings.key}` })
      .where(eq(settings.key, key))
      .returning(rowColumns);
    if (row === undefined) throw new Error(`settings row ${key} is missing`);
    return { ...row, key };
  }

  /** Writes the administrator's value with the time and the author; returns the row after it. */
  async write({ key, value, actorId }: SettingsWrite): Promise<SettingsRow> {
    const [row] = await this.db.client
      .update(settings)
      .set({ value, updatedAt: sql`now()`, updatedBy: actorId })
      .where(eq(settings.key, key))
      .returning(rowColumns);
    if (row === undefined) throw new Error(`settings row ${key} is missing`);
    return { ...row, key };
  }

  /**
   * Writes the value only while the stored one equals `expected` (jsonb equality), leaving the time and the author
   * as they are; false when another write came first.
   */
  async replaceIf({ key, expected, value }: SettingsReplace): Promise<boolean> {
    const written = await this.db.client
      .update(settings)
      .set({ value })
      .where(
        and(
          eq(settings.key, key),
          eq(settings.value, sql`${storableJson(expected)}::jsonb`),
        ),
      )
      .returning({ key: settings.key });
    return written.length > 0;
  }
}
