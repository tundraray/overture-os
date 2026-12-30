import { Inject, Injectable } from '@nestjs/common';
import { calculatePKCECodeChallenge } from 'openid-client';

import { LOGGER, type Logger } from '@overture-os/common';
import {
  desktopRedirectUri,
  LanguageSchema,
  SessionSourceSchema,
  ThemeIdSchema,
  UserStatusSchema,
  type DesktopAuthorization,
  type DesktopAuthorizeBody,
  type DesktopExchangeBody,
  type Language,
  type SignInError,
  type ThemeId,
} from '@overture-os/contracts';
import {
  Db,
  IdentityProvidersRepository,
  IdentityUsersRepository,
  type IdentityUserRow,
} from '@overture-os/db';

import { AuditLog, SYSTEM_ACTOR } from '../../audit/audit-log';
import { httpError } from '../../common/api-error';
import { SettingsService } from '../../settings/settings.service';
import type { AuthUser } from '../auth-user';
import { normalizeIdentifier } from '../identity-fields';
import { hashToken, newToken } from '../opaque-token';
import { SessionStore, type OpenedSession } from '../session/session.store';

import { issueLoginRequest } from './login-request';
import { OidcSignIn, type ReturnFromProvider } from './oidc-sign-in';
import { PasswordSignIn } from './password-sign-in';

/** One sign-in attempt: how the user signs in and what the audit and the log say about it besides the outcome. */
type Attempt = {
  startedAt: number;
  /** Set for a provider sign-in. */
  providerId?: string;
  loginRequestId?: string;
} & (
  | { method: 'password' | 'provider' }
  | { method: 'desktop'; installationId: string }
);

/** A refused sign-in: its real reason goes to the audit and the log, never to the client. */
interface Rejection {
  attempt: Attempt;
  reason: string;
  user: IdentityUserRow | undefined;
  /** The cause behind a provider reason, for the log only. */
  detail?: string;
}

export type ProviderStart =
  | { ok: true; authorizationUrl: URL; state: string }
  | { ok: false; reason: 'provider_unavailable' };

/**
 * An opened session with the user's interface language, for the `aos_locale` cookie (i18n KD-2), and his
 * effective theme — his own, without it the organisation's — for the `aos_theme` cookie (theming KD-3).
 */
export interface SignedIn extends OpenedSession {
  language: Language | null;
  theme: ThemeId;
}

export type ProviderSignIn =
  | {
      ok: true;
      token: string;
      next: string;
      language: Language | null;
      theme: ThemeId;
    }
  | { ok: false; reason: SignInError };

/**
 * Where every way of signing in meets (C3 api): refuses a disabled provider, a provider answer
 * without an email and a disabled user, finds the user by email or creates one without
 * roles, opens the session, records the sign-in time, and writes the attempt to the audit with its
 * real reason (FR-11).
 */
@Injectable()
export class SignInService {
  constructor(
    private readonly db: Db,
    private readonly passwordSignIn: PasswordSignIn,
    private readonly oidcSignIn: OidcSignIn,
    private readonly providers: IdentityProvidersRepository,
    private readonly auditLog: AuditLog,
    private readonly sessionStore: SessionStore,
    private readonly users: IdentityUsersRepository,
    private readonly settings: SettingsService,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /** Consent belongs to the account displayed in the browser, even if another tab signed in. */
  async authorizeDesktop(
    user: AuthUser,
    { port, state, challenge, confirmedUserId }: DesktopAuthorizeBody,
  ): Promise<DesktopAuthorization> {
    if (user.sessionSource !== SessionSourceSchema.enum.web)
      throw httpError('AUTH_REQUIRED');
    if (confirmedUserId !== user.id) throw httpError('ACCOUNT_CHANGED');
    const code = newToken();
    const redirectUri = desktopRedirectUri(port);
    const loginRequestId = await issueLoginRequest(
      this.providers,
      this.logger,
      {
        userId: user.id,
        codeHash: hashToken(code),
        redirectUri,
        challenge,
      },
    );
    this.logger.info('desktop sign-in authorized', {
      userId: user.id,
      sessionId: user.sessionId,
      loginRequestId,
      outcome: 'ok',
    });
    return {
      callbackUrl: `${redirectUri}?${new URLSearchParams({ code, state })}`,
    };
  }

  /** Commit the consumed code and audit together, including a refusal for a disabled account. */
  async exchangeDesktop({
    code,
    redirectUri,
    verifier,
    installationId,
  }: DesktopExchangeBody): Promise<OpenedSession> {
    const startedAt = Date.now();
    const challenge = await calculatePKCECodeChallenge(verifier);
    const session = await this.db.transaction(async () => {
      const request = await this.providers.consumeDesktopLogin({
        codeHash: hashToken(code),
        redirectUri,
        challenge,
      });
      const attempt: Attempt = {
        method: 'desktop',
        installationId,
        startedAt,
        loginRequestId: request?.id,
      };
      const user = request && (await this.users.findById(request.userId));
      if (!user) {
        await this.reject({ attempt, reason: 'invalid_desktop_code', user });
        return undefined;
      }
      return this.openFor(user, attempt);
    });
    if (!session) throw httpError('AUTH_REQUIRED');
    return session;
  }

  /**
   * Flow 2: 401 INVALID_CREDENTIALS for an unknown login and a wrong password alike (AC-01.3);
   * 401 ACCOUNT_DISABLED only after the right password of a disabled user (Invariant 2).
   */
  async signInWithPassword(login: string, password: string): Promise<SignedIn> {
    const attempt: Attempt = { method: 'password', startedAt: Date.now() };
    const check = await this.passwordSignIn.check(login, password);
    if (!check.ok) {
      await this.reject({ attempt, reason: check.reason, user: check.user });
      throw httpError('INVALID_CREDENTIALS');
    }
    const opened = await this.openFor(check.user, attempt);
    if (opened === undefined) throw httpError('ACCOUNT_DISABLED');
    return opened;
  }

  /** Flow 1, start: a disabled or unknown provider is refused with `provider_unavailable` (AC-03.2). */
  async startWithProvider(
    providerId: string,
    next: string,
  ): Promise<ProviderStart> {
    const attempt: Attempt = {
      method: 'provider',
      startedAt: Date.now(),
      providerId,
    };
    const started = await this.oidcSignIn.start(providerId, next);
    if (!started.ok) {
      await this.reject({
        attempt,
        reason: started.reason,
        user: undefined,
        detail: started.detail,
      });
      return { ok: false, reason: started.reason };
    }
    this.logger.info('provider sign-in started', {
      method: attempt.method,
      providerId,
      loginRequestId: started.loginRequestId,
      outcome: 'ok',
      durationMs: Date.now() - attempt.startedAt,
    });
    return {
      ok: true,
      authorizationUrl: started.authorizationUrl,
      state: started.state,
    };
  }

  /**
   * Flow 1, return: the user with the ID token's email ignoring case, or a new one without roles
   * (JIT, AC-04.1, AC-04.2, AC-06.1); every refusal carries its reason (Failure handling, AC-11.3).
   */
  async signInWithProvider(
    callback: ReturnFromProvider,
  ): Promise<ProviderSignIn> {
    const attempt: Attempt = {
      method: 'provider',
      startedAt: Date.now(),
      providerId: callback.providerId,
    };
    const finished = await this.oidcSignIn.finish(callback);
    attempt.loginRequestId = finished.loginRequestId;
    if (!finished.ok) {
      await this.reject({
        attempt,
        reason: finished.reason,
        user: undefined,
        detail: finished.detail,
      });
      return { ok: false, reason: finished.reason };
    }
    const email = normalizeIdentifier(finished.email ?? '');
    if (email === '') {
      await this.reject({ attempt, reason: 'no_email', user: undefined });
      return { ok: false, reason: 'no_email' };
    }
    const user = await this.users.upsertFromProvider({
      email,
      name: finished.name,
    });
    const opened = await this.openFor(user, attempt);
    if (opened === undefined) return { ok: false, reason: 'account_disabled' };
    return {
      ok: true,
      token: opened.token,
      next: finished.next,
      language: opened.language,
      theme: opened.theme,
    };
  }

  /**
   * The session of an active user with his language and effective theme; undefined, with the refusal written, for a
   * disabled one.
   */
  private async openFor(
    user: IdentityUserRow,
    attempt: Attempt,
  ): Promise<SignedIn | undefined> {
    if (user.status === UserStatusSchema.enum.disabled) {
      await this.reject({ attempt, reason: 'account_disabled', user });
      return undefined;
    }
    const opened = await this.db.transaction(async () => {
      const session = await this.sessionStore.open(
        user.id,
        attempt.method === 'desktop'
          ? { source: 'desktop', installationId: attempt.installationId }
          : { source: 'web', installationId: null },
      );
      await this.users.update(user.id, { lastSignInAt: new Date() });
      await this.auditLog.record({
        kind: 'sign_in',
        actor: user.id,
        objectType: 'user',
        objectId: user.id,
        after: auditMethod(attempt),
        outcome: 'ok',
      });
      return session;
    });
    const theme =
      ThemeIdSchema.nullable().parse(user.theme) ??
      (await this.settings.read('appearance_settings')).value.theme;
    this.logger.info('sign-in accepted', {
      ...attemptFields(attempt),
      userId: user.id,
      sessionId: opened.sessionId,
      theme,
      outcome: 'ok',
    });
    return {
      ...opened,
      language: LanguageSchema.nullable().parse(user.language),
      theme,
    };
  }

  private async reject({
    attempt,
    reason,
    user,
    detail,
  }: Rejection): Promise<void> {
    await this.auditLog.record({
      kind: 'sign_in_rejected',
      actor: user?.id ?? SYSTEM_ACTOR,
      objectType: user === undefined ? undefined : 'user',
      objectId: user?.id,
      after: auditMethod(attempt),
      outcome: 'rejected',
      reason,
    });
    this.logger.info('sign-in rejected', {
      ...attemptFields(attempt),
      userId: user?.id ?? null,
      outcome: 'rejected',
      reason,
      ...(detail === undefined ? {} : { detail }),
    });
  }
}

/** The way of signing in as the audit keeps it: the method and, for a provider, which one. */
function auditMethod({ method, providerId }: Attempt) {
  return providerId === undefined ? { method } : { method, providerId };
}

/** The log fields of a sign-in attempt, shared by the accepted and the rejected record. */
function attemptFields({
  method,
  providerId,
  loginRequestId,
  startedAt,
}: Attempt) {
  return {
    method,
    providerId: providerId ?? null,
    loginRequestId: loginRequestId ?? null,
    durationMs: Date.now() - startedAt,
  };
}
