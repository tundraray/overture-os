// theming / preference - API integration (real AppModule + real Postgres, no workers, no model)
// Design Doc: docs/features/theming/design-preference.md (v1.3), KD-1 .. KD-4, Flows 1, 2, 4, Test Strategy (API, e2e with two employees).
// PRD: docs/features/theming/prd.md AC-07.1, AC-08.1, AC-08.2, AC-08.3, AC-08.5.
// Test type: Integration, run by `pnpm --filter api test:e2e` (never in the default `vitest run`).
// Run only against a test database (DATABASE_URL): this config migrates it on load.
//
// Harness and style as in `i18n-web.int.e2e-spec.ts`, whose language choice this feature copies: one `createTestApp()`, the real
// `SessionGuard` and Origin check, employees through `createEmployee`, one table of rows in one test. The organisation's theme is one
// shared row (`appearance_settings`): the test reads it first and puts it back in `finally`.
//
// Budget: Integration 1, E2E 0.
//
// Proven elsewhere and not repeated here:
// - `packages/db/test/migrations.e2e-spec.ts`: the CHECK of the theme column against the contract's set.
// - `enterprise-access-identity.int.e2e-spec.ts`: `/me` of an employee who chose nothing (`theme: null` with the organisation's theme).
// - web tests: the head script, `ThemeSync` and the section "Theme" (AC-07.2, AC-08.4).
// - not automated: the provider sign-in's cookie (the same `setThemeCookie` call on the 302; the password sign-in proves the value).

import { randomUUID } from 'node:crypto';
import {
  AppearanceSettingsSchema,
  CurrentUserSchema,
  THEME_COOKIE,
} from '@overture-os/contracts';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectBody, expectError } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  apiRequest,
  createEmployee,
  seedSuperAdmin,
  sessionCookieOf,
  type Session,
} from './support/session';

const TEST_TIMEOUT_MS = 120_000;
const PASSWORD = 'theme-e2e-password-12';

/** The attributes of `aos_theme` at sign-in: a year, readable by the page's script (no `HttpOnly`), development origin (no `Secure`). */
const YEAR_ATTRIBUTES = ['max-age=31536000', 'path=/', 'samesite=lax'];

/** The cookie `name` of the response: its value and its attributes without the computed `Expires`, lower case and sorted. */
function setCookieOf(response: Response, name: string) {
  const raw = response.headers['set-cookie'] as string[] | string | undefined;
  const headers = typeof raw === 'string' ? [raw] : (raw ?? []);
  const header = headers.find((candidate) => candidate.startsWith(`${name}=`));
  if (header === undefined) return undefined;
  const [pair = '', ...attributes] = header.split(';');
  return {
    value: pair.slice(name.length + 1),
    attributes: attributes
      .map((attribute) => attribute.trim().toLowerCase())
      .filter((attribute) => !attribute.startsWith('expires='))
      .sort(),
  };
}

describe('theming / preference - integration (real AppModule + real Postgres)', () => {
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
  // AC: AC-08.2, AC-08.3 "the employee chooses their own theme or "As in the organisation"; the choice is stored with the employee."
  // AC: AC-07.1 "a theme chosen on one device shows from the first frame after signing in on another" (the API half: the sign-in's cookie).
  // AC: AC-08.1, AC-08.5 "only an administrator changes the organisation's theme; an employee with their own theme does not follow it."
  // Business constraints 1-2: rights (a plain employee is refused and nothing is written), isolation between users.
  // Catches: (1) the theme route writing another employee's row or taking an id from the body; (2) the route open without a session;
  //   (3) a theme outside the set saved; (4) the organisation's theme changed by a plain employee, or the refusal that still writes the
  //   key; (5) a sign-in whose cookie carries the organisation's theme although the employee chose his own, or the reverse, so the first
  //   frame on a new device is painted wrong; (6) the cookie set `HttpOnly`, which the page's script cannot read; (7) `null` not
  //   returning the employee to the organisation's theme; (8) a theme cookie that survives sign-out on a shared computer.
  it(
    'INT-1 AC-07.1, AC-08.1, AC-08.2, AC-08.3, AC-08.5: a theme is saved for the caller only, the organisation theme by an administrator only, sign-in sets the effective theme and sign-out clears it',
    async () => {
      const { app } = harness;
      const loginA = `e2e-theme-a-${randomUUID()}`;
      const loginB = `e2e-theme-b-${randomUUID()}`;
      const admin = await seedSuperAdmin(
        app,
        `e2e-theme-admin-${randomUUID()}`,
        PASSWORD,
      );
      users.push(admin.id);
      const a = await createEmployee(app, admin, {
        login: loginA,
        password: PASSWORD,
      });
      const b = await createEmployee(app, admin, {
        login: loginB,
        password: PASSWORD,
      });
      users.push(a.id, b.id);

      /** `[own theme, organisation's theme]` of the session's employee. */
      const themesOf = async (session: Session) => {
        const me = await expectBody(
          apiRequest(app, session, 'get', '/auth/me'),
          200,
          CurrentUserSchema,
        );
        return [me.theme, me.organizationTheme];
      };
      const putTheme = (session: Session | null, theme: unknown) =>
        apiRequest(app, session, 'put', '/auth/me/theme', { theme });
      const putOrganisation = (session: Session, theme: unknown) =>
        apiRequest(app, session, 'put', '/admin/appearance/settings', {
          theme,
        });
      const organisation = async () =>
        (
          await expectBody(
            apiRequest(app, admin, 'get', '/admin/appearance/settings'),
            200,
            AppearanceSettingsSchema,
          )
        ).theme;
      /** The theme cookie of a password sign-in from a clean client, and the session it opened. */
      const signIn = async (login: string) => {
        const response = await apiRequest(app, null, 'post', '/auth/password', {
          login,
          password: PASSWORD,
        });
        expect(response.status).toBe(204);
        return {
          theme: setCookieOf(response, THEME_COOKIE),
          session: { cookie: sessionCookieOf(response.headers['set-cookie']) },
        };
      };

      const before = await organisation();
      try {
        // The given: the organisation's theme is Graphite, nobody chose his own
        await expectBody(
          putOrganisation(admin, 'graphite'),
          200,
          AppearanceSettingsSchema,
        );
        expect(await themesOf(a)).toEqual([null, 'graphite']);

        // Row 1 - A saves Nord: 204 without a cookie (the web keeps it), A's row only
        const saved = await putTheme(a, 'nord');
        expect(saved.status).toBe(204);
        expect(setCookieOf(saved, THEME_COOKIE)).toBeUndefined();
        expect(await themesOf(a)).toEqual(['nord', 'graphite']);
        expect(await themesOf(b)).toEqual([null, 'graphite']);

        // Row 2 - no session, and a theme outside the set: refused, nothing changes
        expect(
          (await expectError(putTheme(null, 'petrol'), 401)).errorCode,
        ).toBe('AUTH_REQUIRED');
        expect(
          (await expectError(putTheme(a, 'solarized'), 400)).errorCode,
        ).toBe('VALIDATION_FAILED');
        expect(await themesOf(a)).toEqual(['nord', 'graphite']);

        // Row 3 - a plain employee may neither read nor change the organisation's theme; an administrator's wrong theme is 400
        for (const refused of [
          apiRequest(app, b, 'get', '/admin/appearance/settings'),
          putOrganisation(b, 'petrol'),
        ])
          expect((await expectError(refused, 403)).errorCode).toBe(
            'ADMIN_REQUIRED',
          );
        expect(
          (await expectError(putOrganisation(admin, 'solarized'), 400))
            .errorCode,
        ).toBe('VALIDATION_FAILED');
        expect(await organisation()).toBe('graphite');

        // Row 4 - the administrator chooses Petrol: B follows it, A keeps his own
        await expectBody(
          putOrganisation(admin, 'petrol'),
          200,
          AppearanceSettingsSchema,
        );
        expect(await themesOf(a)).toEqual(['nord', 'petrol']);
        expect(await themesOf(b)).toEqual([null, 'petrol']);

        // Row 5 - a sign-in from a clean client carries the effective theme, readable by the page's script
        const againA = await signIn(loginA);
        expect(againA.theme).toEqual({
          value: 'nord',
          attributes: YEAR_ATTRIBUTES,
        });
        expect((await signIn(loginB)).theme).toEqual({
          value: 'petrol',
          attributes: YEAR_ATTRIBUTES,
        });

        // Row 6 - "As in the organisation": A's own theme is gone, his next sign-in carries the organisation's
        expect((await putTheme(a, null)).status).toBe(204);
        expect(await themesOf(a)).toEqual([null, 'petrol']);
        expect((await signIn(loginA)).theme?.value).toBe('petrol');

        // Row 7 - sign-out removes the theme cookie
        const signedOut = await apiRequest(
          app,
          againA.session,
          'post',
          '/auth/sign-out',
        );
        expect(signedOut.status).toBe(204);
        expect(setCookieOf(signedOut, THEME_COOKIE)).toEqual({
          value: '',
          attributes: ['path=/', 'samesite=lax'],
        });
      } finally {
        await expectBody(
          putOrganisation(admin, before),
          200,
          AppearanceSettingsSchema,
        );
      }
    },
    TEST_TIMEOUT_MS,
  );
});
