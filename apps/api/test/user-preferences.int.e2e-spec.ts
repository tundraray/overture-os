import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  CurrentUserSchema,
  LOCALE_COOKIE,
  type CurrentUser,
} from '@overture-os/contracts';

import { SESSION_COOKIE } from '../src/identity/session/session-cookie';

import { expectBody } from './support/api';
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
      for (const session of [b.session, admin]) {
        expect(await languageOf(session)).toEqual({
          language: null,
          cookie: CLEARED,
        });
      }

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
});
