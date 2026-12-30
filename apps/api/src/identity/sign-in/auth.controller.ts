import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';

import { LOGGER, type Logger } from '@overture-os/common';
import {
  AssistantNameBodySchema,
  DesktopAuthorizeBodySchema,
  DesktopExchangeBodySchema,
  LanguageBodySchema,
  NewsSeenBodySchema,
  nextPath,
  NotificationLevelBodySchema,
  PasswordChangeBodySchema,
  PasswordSignInBodySchema,
  SignOutBodySchema,
  ThemeBodySchema,
  TimeZoneBodySchema,
  type AssistantNameBody,
  type CurrentUser,
  type DesktopAuthorization,
  type DesktopAuthorizeBody,
  type DesktopExchangeBody,
  type LanguageBody,
  type NewsSeenBody,
  type NotificationLevelBody,
  type PasswordChangeBody,
  type PasswordSignInBody,
  type ProviderButtonList,
  type SignInError,
  type SignOutBody,
  type ThemeBody,
  type TimeZoneBody,
} from '@overture-os/contracts';

import { AuditLog } from '../../audit/audit-log';
import {
  RouteRequest,
  validFields,
} from '../../common/route-logging.interceptor';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { SettingsService } from '../../settings/settings.service';
import type { AuthedRequest } from '../auth-user';
import { ProvidersService } from '../providers/providers.service';
import { Public } from '../public.decorator';
import {
  clearSessionCookie,
  clearThemeCookie,
  cookieOptions,
  frontendOrigin,
  readCookie,
  readSessionToken,
  setLocaleCookie,
  setSessionCookie,
  setThemeCookie,
} from '../session/session-cookie';
import { SessionStore } from '../session/session.store';
import { UsersService } from '../users/users.service';

import { LOGIN_REQUEST_TTL_MS } from './login-request';
import { SignInService } from './sign-in.service';

/** Binds a provider sign-in to the browser that started it: its value is the request's `state` (DC-4). */
const LOGIN_COOKIE = 'aos_login';

/** The `aos_login` cookie: the options of every API cookie, living as long as the sign-in request. */
function loginCookieOptions(): CookieOptions {
  return { ...cookieOptions(), maxAge: LOGIN_REQUEST_TTL_MS };
}

/** The web's login page with the refusal reason (`uxrd.md` MC-3). */
function loginPageUrl(reason: SignInError, providerId: string): string {
  const query = new URLSearchParams({ error: reason, provider: providerId });
  return `${frontendOrigin()}/login?${query.toString()}`;
}

/** Sign-in and session routes for the web and desktop. */
@Controller('auth')
export class AuthController {
  private readonly logger: Logger;

  constructor(
    private readonly signIn: SignInService,
    private readonly providers: ProvidersService,
    private readonly sessions: SessionStore,
    private readonly users: UsersService,
    private readonly auditLog: AuditLog,
    private readonly settings: SettingsService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'identity.auth' });
  }

  /** The enabled providers in creation order (`created_at`, then `id`). */
  @Public()
  @Get('providers')
  providerButtons(): Promise<ProviderButtonList> {
    return this.providers.buttons();
  }

  @Post('desktop/authorize')
  @HttpCode(200)
  authorizeDesktop(
    @Body(new ZodValidationPipe(DesktopAuthorizeBodySchema))
    body: DesktopAuthorizeBody,
    @Req() req: AuthedRequest,
  ): Promise<DesktopAuthorization> {
    return this.signIn.authorizeDesktop(req.user, body);
  }

  @Public()
  @Post('desktop/exchange')
  @HttpCode(204)
  async exchangeDesktop(
    @Body(new ZodValidationPipe(DesktopExchangeBodySchema))
    body: DesktopExchangeBody,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const session = await this.signIn.exchangeDesktop(body);
    setSessionCookie(res, session.token);
  }

  /** Flow 1, start: 302 to the provider with the `aos_login` cookie, or to the login page. */
  @Public()
  @Get('sign-in/:providerId')
  async startProviderSignIn(
    @Param('providerId') providerId: string,
    @Query('next') next: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const started = await this.signIn.startWithProvider(
      providerId,
      nextPath(next),
    );
    if (!started.ok) {
      res.redirect(302, loginPageUrl(started.reason, providerId));
      return;
    }
    res.cookie(LOGIN_COOKIE, started.state, loginCookieOptions());
    res.redirect(302, started.authorizationUrl.href);
  }

  /** Flow 1, return: 302 to `{FRONTEND_ORIGIN}{next}` with the session cookie, or to the login page with the reason. */
  @Public()
  @Get('oauth/:providerId/callback')
  async providerCallback(
    @Param('providerId') providerId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const signedIn = await this.signIn.signInWithProvider({
      providerId,
      query: new URL(req.originalUrl, 'http://callback.invalid').searchParams,
      loginState: readCookie(req, LOGIN_COOKIE),
    });
    res.clearCookie(LOGIN_COOKIE, loginCookieOptions());
    if (!signedIn.ok) {
      res.redirect(302, loginPageUrl(signedIn.reason, providerId));
      return;
    }
    setSessionCookie(res, signedIn.token);
    setLocaleCookie(res, signedIn.language);
    setThemeCookie(res, signedIn.theme);
    res.redirect(302, `${frontendOrigin()}${signedIn.next}`);
  }

  /**
   * Flow 2: 204 and the session cookie; the refusals come from `SignInService`. Open, yet `SessionGuard`
   * still refuses it without the web's `Origin` (403 ORIGIN_REJECTED), so no foreign page signs anyone in.
   */
  @Public()
  @Post('password')
  @HttpCode(204)
  async password(
    @Body(new ZodValidationPipe(PasswordSignInBodySchema))
    body: PasswordSignInBody,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const signedIn = await this.signIn.signInWithPassword(
      body.login,
      body.password,
    );
    setSessionCookie(res, signedIn.token);
    setLocaleCookie(res, signedIn.language);
    setThemeCookie(res, signedIn.theme);
  }

  /**
   * The user of the session with his own theme and the organisation's; the `aos_locale` cookie follows his
   * choice (i18n KD-2), the theme cookie is the web's to keep (theming KD-3).
   */
  @Get('me')
  async me(
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CurrentUser> {
    const {
      id,
      email,
      name,
      isAdmin,
      hasPassword,
      language,
      trainOwn,
      managePlugins,
      notificationLevel,
      theme,
      timeZone,
      createdAt,
      newsSeenId,
      tourDone,
      assistant,
    } = req.user;
    const { trainingCapUsd } = (
      await this.settings.read('self_learning_settings')
    ).value;
    const organizationTheme = (await this.settings.read('appearance_settings'))
      .value.theme;
    const { maxFileMb } = (await this.settings.read('file_settings')).value;
    setLocaleCookie(res, language);
    return {
      id,
      email,
      name,
      isAdmin,
      hasPassword,
      language,
      trainOwn,
      trainingCapUsd,
      managePlugins,
      notificationLevel,
      theme,
      organizationTheme,
      timeZone,
      maxFileMb,
      createdAt: createdAt.toISOString(),
      newsSeenId,
      tourDone,
      assistant,
    };
  }

  /** 204; the user's other sessions stay (KD-5). 400 VALIDATION_FAILED with `reason`. */
  @Post('password/change')
  @HttpCode(204)
  changePassword(
    @Body(new ZodValidationPipe(PasswordChangeBodySchema))
    body: PasswordChangeBody,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.users.changeOwnPassword(req.user.id, body);
  }

  /** 204 and the new `aos_locale`; only the user of `req.user` changes. */
  @RouteRequest((body) =>
    validFields(LanguageBodySchema, body, ({ language }) => ({ language })),
  )
  @Put('me/language')
  @HttpCode(204)
  async changeLanguage(
    @Body(new ZodValidationPipe(LanguageBodySchema)) body: LanguageBody,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.users.updateOwn(req.user.id, { language: body.language });
    setLocaleCookie(res, body.language);
  }

  /** 204 without a body and without a cookie; null — as in the organisation; only the user of `req.user` changes. */
  @RouteRequest((body) =>
    validFields(ThemeBodySchema, body, ({ theme }) => ({ theme })),
  )
  @Put('me/theme')
  @HttpCode(204)
  changeTheme(
    @Body(new ZodValidationPipe(ThemeBodySchema)) body: ThemeBody,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.users.updateOwn(req.user.id, { theme: body.theme });
  }

  /**
   * 204; the browser's zone of the user of `req.user`. 400 VALIDATION_FAILED — a name the
   * IANA time zone database does not hold.
   */
  @RouteRequest((body) =>
    validFields(TimeZoneBodySchema, body, ({ timeZone }) => ({ timeZone })),
  )
  @Put('me/time-zone')
  @HttpCode(204)
  changeTimeZone(
    @Body(new ZodValidationPipe(TimeZoneBodySchema)) body: TimeZoneBody,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.users.updateOwn(req.user.id, { timeZone: body.timeZone });
  }

  /** 204; only the user of `req.user` changes. */
  @RouteRequest((body) =>
    validFields(NotificationLevelBodySchema, body, ({ level }) => ({ level })),
  )
  @Put('me/notification-level')
  @HttpCode(204)
  changeNotificationLevel(
    @Body(new ZodValidationPipe(NotificationLevelBodySchema))
    body: NotificationLevelBody,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.users.updateOwn(req.user.id, {
      notificationLevel: body.level,
    });
  }

  /** 204; the user of `req.user` names the assistant, an empty name resets it. The name stays out of the route's log. */
  @Put('me/assistant-name')
  @HttpCode(204)
  changeAssistantName(
    @Body(new ZodValidationPipe(AssistantNameBodySchema))
    body: AssistantNameBody,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.users.updateOwn(req.user.id, {
      assistantName: body.name === '' ? null : body.name,
    });
  }

  /** 204; the newest "What's new" entry the user of `req.user` has seen. */
  @RouteRequest((body) =>
    validFields(NewsSeenBodySchema, body, ({ newsSeenId }) => ({ newsSeenId })),
  )
  @Put('me/news-seen')
  @HttpCode(204)
  markNewsSeen(
    @Body(new ZodValidationPipe(NewsSeenBodySchema)) body: NewsSeenBody,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.users.updateOwn(req.user.id, { newsSeenId: body.newsSeenId });
  }

  /** 204; the user of `req.user` finished or skipped the first-run tour, at the time of the request. */
  @Put('me/tour-done')
  @HttpCode(204)
  markTourDone(@Req() req: AuthedRequest): Promise<void> {
    return this.users.updateOwn(req.user.id, { tourDoneAt: new Date() });
  }

  /**
   * 204 always, the session, language and theme cookies cleared; a live cookie's session row is deleted and `sign_out`
   * written to the audit. With `pushEndpoint` this browser's push subscription goes first, with or without a session
   * (attention-push KD-3); without a body no subscription is touched.
   */
  @Public()
  @Post('sign-out')
  @HttpCode(204)
  async signOut(
    @Body(new ZodValidationPipe(SignOutBodySchema.optional()))
    body: SignOutBody | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    if (body?.pushEndpoint !== undefined)
      await this.users.forgetPushDevice(body.pushEndpoint);
    const token = readSessionToken(req);
    clearSessionCookie(res);
    setLocaleCookie(res, null);
    clearThemeCookie(res);
    const session =
      token === undefined ? undefined : await this.sessions.find(token);
    if (session === undefined) return;
    await this.sessions.end(session.sessionId);
    await this.auditLog.record({
      kind: 'sign_out',
      actor: session.user.id,
      objectType: 'user',
      objectId: session.user.id,
      outcome: 'ok',
    });
    this.logger.info('signed out', {
      userId: session.user.id,
      sessionId: session.sessionId,
      outcome: 'ok',
    });
  }
}
