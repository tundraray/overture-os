// The user's own preferences - language, theme, and the news and tour marks: integration (real AppModule + real Postgres, no
// workers, no model). One `createTestApp()`, the real `SessionGuard` and Origin check, users through `createUser`.
// Run only against a test database (DATABASE_URL): this config migrates it on load.
//
// Proven elsewhere and not repeated here:
// - the refusal without a session on every route: the route walk of `enterprise-access-identity.int.e2e-spec.ts`, INT-1; `/me` of a
//   user who chose nothing: the same file.
// - a value outside the set: the contract schema, wired by `ZodValidationPipe` (`zod-validation.pipe.spec.ts`).
// - web tests: the head script, `ThemeSync`, the section "Theme", the news dot and window, the tour, a save that fails.

import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AppearanceSettingsSchema,
  CurrentUserSchema,
  LOCALE_COOKIE,
  THEME_COOKIE,
  type CurrentUser,
} from '@overture-os/contracts';

import { SESSION_COOKIE } from '../src/identity/session/session-cookie';

import { expectBody, expectError } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  apiRequest,
  createUser,
  seedSuperAdmin,
  sessionCookieOf,
  type Session,
} from './support/session';

const TEST_TIMEOUT_MS = 120_000;
const PASSWORD = 'preferences-e2e-password-12';

/** The `Expires` of a cookie the API removes. */
const EXPIRED = 'expires=thu, 01 jan 1970 00:00:00 gmt';

/** `aos_locale=ru` as the API sets it: the session cookie's attributes, no expiry (development origin, so no `Secure`). */
const SET_RU = {
  value: 'ru',
  attributes: ['httponly', 'path=/', 'samesite=lax'],
};
/** A cookie removed by the API: empty value, expired in 1970, the same attributes. */
const CLEARED = {
  value: '',
  attributes: [EXPIRED, 'httponly', 'path=/', 'samesite=lax'],
};
/** The attributes of `aos_theme` at sign-in: a year, readable by the page's script (no `HttpOnly`). */
const YEAR_ATTRIBUTES = ['max-age=31536000', 'path=/', 'samesite=lax'];

/**
 * The cookie `name` of the response's `Set-Cookie` headers: its value and its attributes, lower case and sorted, without
 * an `Expires` computed from now.
 */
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
      .filter(
        (attribute) =>
          !attribute.startsWith('expires=') || attribute === EXPIRED,
      )
      .sort(),
  };
}

describe("the user's preferences - integration (real AppModule + real Postgres)", () => {
  let harness: TestApp;
  let admin: Session;
  const adminLogin = `e2e-preferences-admin-${randomUUID()}`;
  /** The users this file created; `afterAll` deletes exactly these rows and their audit records. */
  const users: string[] = [];

  beforeAll(async () => {
    harness = await createTestApp();
    admin = await seedSuperAdmin(harness.app, adminLogin, PASSWORD);
    users.push(admin.id);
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

  async function newUser(): Promise<{ login: string; session: Session }> {
    const login = `e2e-preferences-${randomUUID()}`;
    const session = await createUser(harness.app, admin, {
      login,
      password: PASSWORD,
    });
    users.push(session.id);
    return { login, session };
  }

  /** `GET /auth/me` of the session's user: the body and the response with its cookies. */
  async function readMe(
    session: Session,
  ): Promise<{ me: CurrentUser; response: Response }> {
    const response = await apiRequest(harness.app, session, 'get', '/auth/me');
    return { me: await expectBody(response, 200, CurrentUserSchema), response };
  }

  /** A password sign-in from a client without cookies. */
  async function signIn(login: string): Promise<Response> {
    const response = await apiRequest(
      harness.app,
      null,
      'post',
      '/auth/password',
      { login, password: PASSWORD },
    );
    expect(response.status).toBe(204);
    return response;
  }

  /** The sign-out of the session a sign-in opened. */
  async function signOut(signedIn: Response): Promise<Response> {
    const response = await apiRequest(
      harness.app,
      { cookie: sessionCookieOf(signedIn.headers['set-cookie']) },
      'post',
      '/auth/sign-out',
    );
    expect(response.status).toBe(204);
    return response;
  }

  // Catches: the language route writing another user's row; a choice that is saved but never comes back on a new sign-in; a
  //   stale `aos_locale` that survives sign-out and shows the next person on a shared computer the previous user's language; a
  //   cookie that disagrees with the profile after `GET /auth/me`.
  it(
    'a language change reaches only the signed-in user, comes back on a new sign-in, and the aos_locale cookie is set by the choice and cleared by sign-out',
    async () => {
      const a = await newUser();
      const b = await newUser();
      const languageOf = async (session: Session) => {
        const { me, response } = await readMe(session);
        return {
          language: me.language,
          cookie: setCookieOf(response, LOCALE_COOKIE),
        };
      };
      const putLanguage = (session: Session, language: string) =>
        apiRequest(harness.app, session, 'put', '/auth/me/language', {
          language,
        });

      // A saves `ru`: 204 with the cookie, and the profile and its cookie agree
      const saved = await putLanguage(a.session, 'ru');
      expect(saved.status).toBe(204);
      expect(setCookieOf(saved, LOCALE_COOKIE)).toEqual(SET_RU);
      expect(await languageOf(a.session)).toEqual({
        language: 'ru',
        cookie: SET_RU,
      });

      // B and the administrator are untouched by A's change; B's own change leaves A at `ru`
      for (const session of [b.session, admin])
        expect(await languageOf(session)).toEqual({
          language: null,
          cookie: CLEARED,
        });
      expect((await putLanguage(b.session, 'en')).status).toBe(204);
      expect((await languageOf(b.session)).language).toBe('en');
      expect((await languageOf(a.session)).language).toBe('ru');

      // A new sign-in from a clean client brings each user's own choice back as the cookie
      const againA = await signIn(a.login);
      expect(setCookieOf(againA, SESSION_COOKIE)?.value).not.toBe('');
      expect(setCookieOf(againA, LOCALE_COOKIE)).toEqual(SET_RU);
      expect(setCookieOf(await signIn(b.login), LOCALE_COOKIE)).toEqual({
        ...SET_RU,
        value: 'en',
      });
      const againAdmin = await signIn(adminLogin);
      expect(setCookieOf(againAdmin, SESSION_COOKIE)?.value).not.toBe('');
      expect(setCookieOf(againAdmin, LOCALE_COOKIE)).toEqual(CLEARED);

      // Sign-out removes both cookies
      const signedOut = await signOut(againA);
      expect(setCookieOf(signedOut, SESSION_COOKIE)).toEqual(CLEARED);
      expect(setCookieOf(signedOut, LOCALE_COOKIE)).toEqual(CLEARED);
    },
    TEST_TIMEOUT_MS,
  );

  // The organisation's theme is one shared row: the test reads it first and puts it back in `finally`.
  // Catches: the theme route writing another user's row; the organisation's theme read or changed by a plain user, or a refusal
  //   that still writes it; a sign-in whose cookie carries the organisation's theme although the user chose his own, or the
  //   reverse; the cookie set `HttpOnly`, which the page's script cannot read; `null` not returning the user to the
  //   organisation's theme; a theme cookie that survives sign-out on a shared computer.
  it(
    'a theme is saved for the caller only, the organisation theme by an administrator only, sign-in sets the effective theme and sign-out clears it',
    async () => {
      const { app } = harness;
      const a = await newUser();
      const b = await newUser();
      /** `[own theme, organisation's theme]` of the session's user. */
      const themesOf = async (session: Session) => {
        const { me } = await readMe(session);
        return [me.theme, me.organizationTheme];
      };
      const putTheme = (session: Session, theme: string | null) =>
        apiRequest(app, session, 'put', '/auth/me/theme', { theme });
      const putOrganisation = (session: Session, theme: string) =>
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

      const before = await organisation();
      try {
        // Given: the organisation's theme is Graphite, nobody chose his own
        await expectBody(
          putOrganisation(admin, 'graphite'),
          200,
          AppearanceSettingsSchema,
        );
        expect(await themesOf(a.session)).toEqual([null, 'graphite']);

        // A saves Nord: 204 without a cookie (the web keeps it), A's row only
        const saved = await putTheme(a.session, 'nord');
        expect(saved.status).toBe(204);
        expect(setCookieOf(saved, THEME_COOKIE)).toBeUndefined();
        expect(await themesOf(a.session)).toEqual(['nord', 'graphite']);
        expect(await themesOf(b.session)).toEqual([null, 'graphite']);

        // A plain user may neither read nor change the organisation's theme
        for (const refused of [
          apiRequest(app, b.session, 'get', '/admin/appearance/settings'),
          putOrganisation(b.session, 'petrol'),
        ])
          expect((await expectError(refused, 403)).errorCode).toBe(
            'ADMIN_REQUIRED',
          );
        expect(await organisation()).toBe('graphite');

        // The administrator chooses Petrol: B follows it, A keeps his own
        await expectBody(
          putOrganisation(admin, 'petrol'),
          200,
          AppearanceSettingsSchema,
        );
        expect(await themesOf(a.session)).toEqual(['nord', 'petrol']);
        expect(await themesOf(b.session)).toEqual([null, 'petrol']);

        // A sign-in from a clean client carries the effective theme, readable by the page's script
        const againA = await signIn(a.login);
        expect(setCookieOf(againA, THEME_COOKIE)).toEqual({
          value: 'nord',
          attributes: YEAR_ATTRIBUTES,
        });
        expect(setCookieOf(await signIn(b.login), THEME_COOKIE)).toEqual({
          value: 'petrol',
          attributes: YEAR_ATTRIBUTES,
        });

        // "As in the organisation": A's own theme is gone, his next sign-in carries the organisation's
        expect((await putTheme(a.session, null)).status).toBe(204);
        expect(await themesOf(a.session)).toEqual([null, 'petrol']);
        expect(setCookieOf(await signIn(a.login), THEME_COOKIE)?.value).toBe(
          'petrol',
        );

        // Sign-out removes the theme cookie
        expect(setCookieOf(await signOut(againA), THEME_COOKIE)).toEqual({
          value: '',
          attributes: [EXPIRED, 'path=/', 'samesite=lax'],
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

  // Catches: either route writing a row other than the session's user's, or taking the user from the body; a mark not saved or
  //   not returned by `/me`, so the dot or the tour comes back on every load; a later mark that does not replace the earlier one.
  it(
    "the news and tour marks are saved for the session's user only, and /me returns them",
    async () => {
      const { session: anna } = await newUser();
      const { session: boris } = await newUser();
      const marksOf = async (session: Session) => {
        const { me } = await readMe(session);
        return { newsSeenId: me.newsSeenId, tourDone: me.tourDone };
      };
      const put = async (session: Session, path: string, body?: object) =>
        (await apiRequest(harness.app, session, 'put', path, body)).status;

      // Anna's marks; the body names Boris, which the route must ignore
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

      // Boris's own mark leaves Anna's as it was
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
