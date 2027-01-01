import { and, eq } from 'drizzle-orm';

import type { Db } from '../db';
import { appConsents } from '../schema';

/** The key of a consent: who gave it, to which app, for which version. */
export interface AppConsentKey {
  readonly viewerId: string;
  readonly appId: string;
  readonly version: number;
}

/** Drizzle queries of `app_consents`. */
export class AppConsentsRepository {
  constructor(private readonly db: Db) {}

  async exists(key: AppConsentKey): Promise<boolean> {
    const rows = await this.db.client
      .select({ version: appConsents.version })
      .from(appConsents)
      .where(
        and(
          eq(appConsents.viewerId, key.viewerId),
          eq(appConsents.appId, key.appId),
          eq(appConsents.version, key.version),
        ),
      );

    return rows.length > 0;
  }

  /** Adds the consent; a second consent to the same version changes nothing. */
  async insert(key: AppConsentKey): Promise<void> {
    await this.db.client.insert(appConsents).values(key).onConflictDoNothing();
  }
}
