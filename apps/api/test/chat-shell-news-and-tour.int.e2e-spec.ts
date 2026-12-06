// chat-shell / news-and-tour - API integration (real AppModule + real Postgres, no workers, no model)
// Design Doc: docs/features/chat-shell/design-news-and-tour.md, KD-1, Contract Definitions, DC-5, Security Considerations.
// Test type: Integration, run by `pnpm --filter api test:e2e` (never in the default `vitest run`).
// Run only against a test database (DATABASE_URL): this config migrates it on load.
//
// Harness as in `theming-preference.int.e2e-spec.ts`: one `createTestApp()`, the real `SessionGuard` and Origin check, employees through
// `createEmployee`. Budget: Integration 1, E2E 0.
//
// Proven elsewhere and not repeated here:
// - `enterprise-access-identity.int.e2e-spec.ts`: `/me` of a new employee (`newsSeenId: null`, `tourDone: false`), and INT-1's route walk
//   (every route closed without a session, the two `PUT` routes included).
// - web tests and the browser check: the dot, the window, the tour and what happens when a save fails (DC-1 .. DC-4).

import { randomUUID } from 'node:crypto';
import { CurrentUserSchema } from '@overture-os/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectBody } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  apiRequest,
  createEmployee,
  seedSuperAdmin,
  type Session,
} from './support/session';

const TEST_TIMEOUT_MS = 120_000;

describe('chat-shell / news-and-tour - integration (real AppModule + real Postgres)', () => {
  let harness: TestApp;
  /** The employees this file created; `afterAll` deletes exactly these rows and their audit records. */
  const users: string[] = [];

  beforeAll(async () => {
    harness = await createTestApp();
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (harness === undefined) return;
    try {
      await harness.pool.query(
        'DELETE FROM app.audit_events WHERE actor = ANY($1::text[]) OR object_id = ANY($1::text[])',
        [users],
      );
      await harness.pool.query(
        'DELETE FROM app.identity_users WHERE id = ANY($1::uuid[])',
        [users],
      );
    } finally {
      await harness.close();
    }
  }, TEST_TIMEOUT_MS);

  // INT-1 -------------------------------------------------------------------------------------------------------------
  // AC: DC-5 "the marks of one employee do not change the answer of `GET /api/auth/me` of another: after Anna opened What's new and
  //   finished the tour, Boris's `newsSeenId` and `tourDone` are as before" (Для ревью тестов: изоляция); Contract Definitions of
  //   `PUT /api/auth/me/news-seen` and `PUT /api/auth/me/tour-done` (204, the employee of the session only).
  // Business constraints: isolation between users.
  // Catches: (1) either route writing a row other than the session's employee's, or taking the employee from the body; (2) a mark
  //   not saved or not returned by `/me`, so the dot or the tour comes back on every load; (3) a later mark that does not replace
  //   the earlier `newsSeenId`.
  it(
    "INT-1 DC-5: each PUT saves the mark of the session's employee only, and /me returns it",
    async () => {
      const { app } = harness;
      const admin = await seedSuperAdmin(app, `e2e-news-admin-${randomUUID()}`);
      const anna = await createEmployee(app, admin);
      const boris = await createEmployee(app, admin);
      users.push(admin.id, anna.id, boris.id);

      const marksOf = async (session: Session) => {
        const me = await expectBody(
          apiRequest(app, session, 'get', '/auth/me'),
          200,
          CurrentUserSchema,
        );
        return { newsSeenId: me.newsSeenId, tourDone: me.tourDone };
      };
      const put = async (session: Session, path: string, body?: object) =>
        (await apiRequest(app, session, 'put', path, body)).status;

      // Anna's marks; the body names Boris, which the route must ignore.
      expect([
        await put(anna, '/auth/me/news-seen', {
          newsSeenId: 'news-1',
          userId: boris.id,
        }),
        await put(anna, '/auth/me/news-seen', { newsSeenId: 'news-2' }),
        await put(anna, '/auth/me/tour-done'),
      ]).toEqual([204, 204, 204]);

      expect({
        anna: await marksOf(anna),
        boris: await marksOf(boris),
      }).toEqual({
        anna: { newsSeenId: 'news-2', tourDone: true },
        boris: { newsSeenId: null, tourDone: false },
      });

      // Boris's own mark leaves Anna's as it was.
      expect(
        await put(boris, '/auth/me/news-seen', { newsSeenId: 'news-1' }),
      ).toBe(204);
      expect({
        anna: await marksOf(anna),
        boris: await marksOf(boris),
      }).toEqual({
        anna: { newsSeenId: 'news-2', tourDone: true },
        boris: { newsSeenId: 'news-1', tourDone: false },
      });
    },
    TEST_TIMEOUT_MS,
  );
});
