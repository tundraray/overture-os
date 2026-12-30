import { z } from 'zod';

import type { AttentionEvent } from '../conversations/chat';

/** Page size of GET /api/admin/users (design-identity, Runtime settings). */
export const ADMIN_USER_PAGE_SIZE = 50;
/** Max length of a role name after trimming. */
export const ROLE_NAME_MAX_LENGTH = 80;
/** Max length of a sign-in provider name (the button label). */
export const PROVIDER_NAME_MAX_LENGTH = 60;
/** Max length of the name a user gives the assistant, after trimming. */
export const ASSISTANT_NAME_MAX_LENGTH = 40;

/** Error codes of the identity part (`errorCode` of ApiErrorSchema). */
export const IdentityErrorCode = {
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  ACCOUNT_DISABLED: 'ACCOUNT_DISABLED',
  ACCOUNT_CHANGED: 'ACCOUNT_CHANGED',
  ADMIN_REQUIRED: 'ADMIN_REQUIRED',
  ORIGIN_REJECTED: 'ORIGIN_REJECTED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  LOGIN_TAKEN: 'LOGIN_TAKEN',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  USER_NOT_FOUND: 'USER_NOT_FOUND',
  NOT_LOCAL_ACCOUNT: 'NOT_LOCAL_ACCOUNT',
  ROLE_NOT_FOUND: 'ROLE_NOT_FOUND',
  ROLE_NAME_TAKEN: 'ROLE_NAME_TAKEN',
  BUILTIN_ROLE: 'BUILTIN_ROLE',
  PROVIDER_NOT_FOUND: 'PROVIDER_NOT_FOUND',
  PROVIDER_INCOMPLETE: 'PROVIDER_INCOMPLETE',
  PROVIDER_CHECK_FAILED: 'PROVIDER_CHECK_FAILED',
  PUBLIC_URL_REQUIRED: 'PUBLIC_URL_REQUIRED',
} as const;
export type IdentityErrorCode =
  (typeof IdentityErrorCode)[keyof typeof IdentityErrorCode];

/** `reason` of a 400 VALIDATION_FAILED answered by the identity service. */
export const IdentityValidationReason = {
  WRONG_CURRENT_PASSWORD: 'wrong_current_password',
  WEAK_PASSWORD: 'weak_password',
  NOT_LOCAL_ACCOUNT: 'not_local_account',
  UNKNOWN_TYPE: 'unknown_type',
  INVALID_CURSOR: 'invalid_cursor',
} as const;
export type IdentityValidationReason =
  (typeof IdentityValidationReason)[keyof typeof IdentityValidationReason];

/** `reason` of a 422 PROVIDER_CHECK_FAILED. */
export const ProviderCheckFailure = {
  INSECURE_URL: 'insecure_url',
  UNREACHABLE: 'unreachable',
  INVALID_DOCUMENT: 'invalid_document',
} as const;
export type ProviderCheckFailure =
  (typeof ProviderCheckFailure)[keyof typeof ProviderCheckFailure];

/** `error` query parameter of the /login redirect after a failed provider sign-in (uxrd MC-3). */
export const SignInErrorSchema = z.enum([
  'cancelled',
  'failed',
  'no_email',
  'account_disabled',
  'provider_unavailable',
]);
export type SignInError = z.infer<typeof SignInErrorSchema>;

const IdSchema = z.uuid();
/** Any non-empty password: length rules are the service's `weak_password`, so the reason reaches the client. */
const PasswordSchema = z.string().min(1);
const RoleNameSchema = z.string().trim().min(1).max(ROLE_NAME_MAX_LENGTH);
const ProviderNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(PROVIDER_NAME_MAX_LENGTH);
/** An opaque page cursor of a request. */
export const CursorSchema = z.string().min(1).max(512);

// ---------- Sign-in and session ----------

/** The server chooses a session source when opening the session. */
export const SessionSourceSchema = z.enum(['web', 'desktop']);
export type SessionSource = z.infer<typeof SessionSourceSchema>;

const DesktopTokenSchema = z.base64url().length(43);
const DesktopLoopbackUrlSchema = z.url({
  protocol: /^http$/,
  hostname: /^127\.0\.0\.1$/,
});

/** The callback is always the desktop listener on IPv4 loopback. */
export function desktopRedirectUri(port: number): string {
  return `http://127.0.0.1:${port}/callback`;
}

export const DesktopLoginQuerySchema = z.strictObject({
  port: z.int().min(1).max(65535),
  state: DesktopTokenSchema,
  challenge: DesktopTokenSchema,
});
export type DesktopLoginQuery = z.infer<typeof DesktopLoginQuerySchema>;

/** Web confirms the account it displayed. Only the session grants access. */
export const DesktopAuthorizeBodySchema = DesktopLoginQuerySchema.extend({
  confirmedUserId: IdSchema,
});
export type DesktopAuthorizeBody = z.infer<typeof DesktopAuthorizeBodySchema>;

export const DesktopAuthorizationSchema = z.object({
  callbackUrl: DesktopLoopbackUrlSchema,
});
export type DesktopAuthorization = z.infer<typeof DesktopAuthorizationSchema>;

export const DesktopExchangeBodySchema = z.strictObject({
  code: DesktopTokenSchema,
  redirectUri: DesktopLoopbackUrlSchema,
  verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
  /** The random number the app gave itself at its first sign-in; it grants nothing without the session's user. */
  installationId: z.uuid(),
});
export type DesktopExchangeBody = z.infer<typeof DesktopExchangeBodySchema>;

/** The interface languages a user can choose (i18n design-web.md, KD-4). */
export const LanguageSchema = z.enum(['en', 'ru']);
export type Language = z.infer<typeof LanguageSchema>;

/** The cookie the API writes with the user's language and the Next server reads (i18n design-web.md, KD-2). */
export const LOCALE_COOKIE = 'aos_locale';

/** The built-in colour themes in card order (theming design-preference.md, KD-6). */
export const ThemeIdSchema = z.enum(['graphite', 'petrol', 'nord']);
export type ThemeId = z.infer<typeof ThemeIdSchema>;

/** The cookie with the theme of this browser: the web's head script reads it, the API writes it at sign-in (KD-3). */
export const THEME_COOKIE = 'aos_theme';

/**
 * Which events the web notifies the user about (live-feed design-server.md, KD-7): `all`, decisions and
 * failures only, or none. The user's default and a conversation's own level take these values.
 */
export const NotificationLevelSchema = z.enum([
  'all',
  'decisions_and_failures',
  'off',
]);
export type NotificationLevel = z.infer<typeof NotificationLevelSchema>;

/**
 * Whether an attention event is shown (attention-push KD-5): the conversation's own level beats the user's
 * default; `off` stays silent, `decisions_and_failures` passes all but the answer. The tab and push call it.
 */
export function levelAllows({
  threadLevel,
  userLevel,
  event,
}: {
  threadLevel: NotificationLevel | null;
  userLevel: NotificationLevel;
  event: AttentionEvent;
}): boolean {
  const level = threadLevel ?? userLevel;
  if (level === 'off') return false;
  return level === 'all' || event !== 'answer';
}

/** Whether a notice is shown: it has no conversation, so the user's own level decides, as for a failure. */
export function levelAllowsNotice(userLevel: NotificationLevel): boolean {
  return levelAllows({ threadLevel: null, userLevel, event: 'failure' });
}

/**
 * Response of GET /api/auth/me. `name` is an empty string when there is no name; `language` is null
 * while the user has not chosen one; `notificationLevel` is the user's default level; `theme` is null
 * while the user follows `organizationTheme` (theming design-preference.md, KD-4).
 */
export const CurrentUserSchema = z.object({
  id: IdSchema,
  email: z.string(),
  name: z.string(),
  isAdmin: z.boolean(),
  hasPassword: z.boolean(),
  language: LanguageSchema.nullable(),
  /** The role's right to train own agents; with `trainingCapUsd`, the cap of one training now (design-test-run.md, KD-6). */
  trainOwn: z.boolean(),
  trainingCapUsd: z.number(),
  /** The role's right to lead plugins (plugins KD-7). */
  managePlugins: z.boolean(),
  notificationLevel: NotificationLevelSchema,
  theme: ThemeIdSchema.nullable(),
  organizationTheme: ThemeIdSchema,
  /** The browser's IANA time zone; null until the web reports it (turn-context KD-1). */
  timeZone: z.string().nullable(),
  /** The largest conversation file, in megabytes (conversation-files KD-3). */
  maxFileMb: z.number().int().positive(),
  /** When the user was created, ISO 8601 UTC: the web compares the tour's release and entry dates with it (news-and-tour KD-2). */
  createdAt: z.iso.datetime(),
  /** Id of the newest "What's new" entry the user has seen; null until the window was opened. */
  newsSeenId: z.string().nullable(),
  /** Whether the user finished or skipped the first-run tour. */
  tourDone: z.boolean(),
  /** The permanent assistant conversation; `name: null` — the default name in the page's language. */
  assistant: z.object({ threadId: IdSchema, name: z.string().nullable() }),
});
export type CurrentUser = z.infer<typeof CurrentUserSchema>;

/** Whether the name is a time zone of the IANA database the runtime knows. */
function knownTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Body of PUT /api/auth/me/time-zone: the browser's IANA time zone (turn-context KD-1). */
export const TimeZoneBodySchema = z.object({
  timeZone: z.string().min(1).refine(knownTimeZone, 'unknown time zone'),
});
export type TimeZoneBody = z.infer<typeof TimeZoneBodySchema>;

/** Body of PUT /api/auth/me/theme: the user's own theme, or null — as in the organisation (KD-1). */
export const ThemeBodySchema = z.object({ theme: ThemeIdSchema.nullable() });
export type ThemeBody = z.infer<typeof ThemeBodySchema>;

/** Body of PUT /api/auth/me/news-seen: the newest entry the user has seen; not checked against the list (news-and-tour). */
export const NewsSeenBodySchema = z.object({
  newsSeenId: z.string().min(1).max(100),
});
export type NewsSeenBody = z.infer<typeof NewsSeenBodySchema>;

/** Body of PUT /api/auth/me/assistant-name; an empty name after trimming resets it to the default one. */
export const AssistantNameBodySchema = z.object({
  name: z.string().trim().max(ASSISTANT_NAME_MAX_LENGTH),
});
export type AssistantNameBody = z.infer<typeof AssistantNameBodySchema>;

/** Body of PUT /api/auth/me/language. */
export const LanguageBodySchema = z.object({ language: LanguageSchema });
export type LanguageBody = z.infer<typeof LanguageBodySchema>;

/** Body of PUT /api/auth/me/notification-level: the user's default level. */
export const NotificationLevelBodySchema = z.object({
  level: NotificationLevelSchema,
});
export type NotificationLevelBody = z.infer<typeof NotificationLevelBodySchema>;

/** Body of POST /api/auth/password. */
export const PasswordSignInBodySchema = z.object({
  login: z.string().min(1),
  password: PasswordSchema,
});
export type PasswordSignInBody = z.infer<typeof PasswordSignInBodySchema>;

/** Body of POST /api/auth/password/change. */
export const PasswordChangeBodySchema = z.object({
  currentPassword: PasswordSchema,
  newPassword: PasswordSchema,
});
export type PasswordChangeBody = z.infer<typeof PasswordChangeBodySchema>;

export const ProviderTypeSchema = z.enum(['google', 'oidc']);
export type ProviderType = z.infer<typeof ProviderTypeSchema>;

/** One enabled provider on the sign-in page (GET /api/auth/providers, creation order). */
export const ProviderButtonSchema = z.object({
  id: IdSchema,
  name: z.string(),
  type: ProviderTypeSchema,
});

export const ProviderButtonListSchema = z.array(ProviderButtonSchema);
export type ProviderButtonList = z.infer<typeof ProviderButtonListSchema>;

// ---------- Admin: users ----------

export const UserStatusSchema = z.enum(['active', 'disabled']);
export type UserStatus = z.infer<typeof UserStatusSchema>;

const RoleRefSchema = z.object({ id: IdSchema, name: z.string() });

export const AdminUserSummarySchema = z.object({
  id: IdSchema,
  email: z.string(),
  name: z.string(),
  /** Login of a local account, `null` for provider-only accounts. */
  login: z.string().nullable(),
  status: UserStatusSchema,
  lastSignInAt: z.iso.datetime().nullable(),
  roles: z.array(RoleRefSchema),
});
export type AdminUserSummary = z.infer<typeof AdminUserSummarySchema>;

/** Query of GET /api/admin/users. `cursor` is opaque: pass `nextCursor` of the previous page as is. */
export const AdminUserListQuerySchema = z.object({
  query: z.string().optional(),
  cursor: CursorSchema.optional(),
});
export type AdminUserListQuery = z.infer<typeof AdminUserListQuerySchema>;

export const AdminUserPageSchema = z.object({
  users: z.array(AdminUserSummarySchema).max(ADMIN_USER_PAGE_SIZE),
  nextCursor: z.string().min(1).nullable(),
});
export type AdminUserPage = z.infer<typeof AdminUserPageSchema>;

/** GET /api/admin/users for a user who is not an administrator: active users as "Share" picks them. */
export const ShareUserPageSchema = z.object({
  users: z
    .array(AdminUserSummarySchema.pick({ id: true, name: true, email: true }))
    .max(ADMIN_USER_PAGE_SIZE),
  nextCursor: z.string().min(1).nullable(),
});
export type ShareUserPage = z.infer<typeof ShareUserPageSchema>;

/** Response of GET /api/admin/users/:id: where the admin right comes from. */
export const AdminUserDetailSchema = AdminUserSummarySchema.extend({
  adminRight: z.object({
    personal: z.boolean(),
    roles: z.array(RoleRefSchema),
  }),
});
export type AdminUserDetail = z.infer<typeof AdminUserDetailSchema>;

/** Body of POST /api/admin/users: a local account without roles (FR-33). */
export const CreateLocalUserBodySchema = z.object({
  login: z.string().trim().min(1),
  name: z.string().trim(),
  email: z.email(),
  password: PasswordSchema,
});
export type CreateLocalUserBody = z.infer<typeof CreateLocalUserBodySchema>;

/** Body of PUT /api/admin/users/:id/password. */
export const ResetPasswordBodySchema = z.object({ password: PasswordSchema });
export type ResetPasswordBody = z.infer<typeof ResetPasswordBodySchema>;

/** Body of PUT /api/admin/users/:id/admin. */
export const SetPersonalAdminBodySchema = z.object({ enabled: z.boolean() });
export type SetPersonalAdminBody = z.infer<typeof SetPersonalAdminBodySchema>;

// ---------- Admin: roles ----------

/** Kind of a built-in role (access-levels KD-5): at most one role of each kind. */
export const BuiltinRoleKindSchema = z.enum(['super_admin', 'everyone']);
export type BuiltinRoleKind = z.infer<typeof BuiltinRoleKindSchema>;

export const RoleSummarySchema = z.object({
  id: IdSchema,
  name: z.string(),
  /** Null for "All users": its membership is implicit (access-levels KD-5). */
  memberCount: z.number().int().nonnegative().nullable(),
  isAdmin: z.boolean(),
  /** The right to train the user's own agents (KD-8). */
  trainOwn: z.boolean(),
  /** The right to train any agent of the catalogue or the panel (KD-8). */
  trainAny: z.boolean(),
  /** The right to lead plugins (plugins KD-7). */
  managePlugins: z.boolean(),
  /** The kind of a built-in role; null for a role an administrator created. */
  builtinKind: BuiltinRoleKindSchema.nullable(),
});
export type RoleSummary = z.infer<typeof RoleSummarySchema>;

/** Response of GET /api/admin/roles: roles ordered by name. */
export const RoleListSchema = z.array(RoleSummarySchema);
export type RoleList = z.infer<typeof RoleListSchema>;

/** Response of GET /api/admin/roles/:id. */
export const RoleDetailSchema = RoleSummarySchema.extend({
  members: z.array(
    z.object({ id: IdSchema, name: z.string(), email: z.string() }),
  ),
});
export type RoleDetail = z.infer<typeof RoleDetailSchema>;

/**
 * Body of POST /api/admin/roles; `copyFrom` — the id of a role whose levels and model grants the new role copies,
 * without its users, the admin right or the training rights (access-levels AC-37.8).
 */
export const CreateRoleBodySchema = z.object({
  name: RoleNameSchema,
  copyFrom: IdSchema.optional(),
});
export type CreateRoleBody = z.infer<typeof CreateRoleBodySchema>;

/** Body of PATCH /api/admin/roles/:id: at least one of `name`, `isAdmin`, `trainOwn`, `trainAny`, `managePlugins`. */
export const UpdateRoleBodySchema = z
  .object({
    name: RoleNameSchema.optional(),
    isAdmin: z.boolean().optional(),
    trainOwn: z.boolean().optional(),
    trainAny: z.boolean().optional(),
    managePlugins: z.boolean().optional(),
  })
  .refine((body) => Object.values(body).some((v) => v !== undefined), {
    message: 'name, isAdmin, trainOwn, trainAny or managePlugins is required',
  });
export type UpdateRoleBody = z.infer<typeof UpdateRoleBodySchema>;

// ---------- Admin: providers ----------

/** Settings as an admin sends them; `clientSecret` is replaced only when present. */
const ProviderOptionsInputSchema = z.object({
  issuer: z.string().min(1).optional(),
  clientId: z.string().min(1).optional(),
  clientSecret: z.string().min(1).optional(),
});

/** Provider settings as the server shows them: no secret value, only whether it is set. */
export const ProviderOptionsViewSchema = z.object({
  clientId: z.string().nullable(),
  /** Only `oidc` has an issuer; `google` uses the one fixed in code. */
  issuer: z.string().nullable().optional(),
  clientSecretSet: z.boolean(),
});
export type ProviderOptionsView = z.infer<typeof ProviderOptionsViewSchema>;

/** Values the admin copies into the app registration at the provider. */
export const ProviderDataSchema = z.object({
  redirectUri: z.string(),
  scopes: z.string(),
});

/** Row of GET /api/admin/providers (creation order). */
export const ProviderSummarySchema = z.object({
  id: IdSchema,
  type: ProviderTypeSchema,
  name: z.string(),
  enabled: z.boolean(),
});
export type ProviderSummary = z.infer<typeof ProviderSummarySchema>;

export const ProviderListSchema = z.array(ProviderSummarySchema);
export type ProviderList = z.infer<typeof ProviderListSchema>;

export const ProviderViewSchema = ProviderSummarySchema.extend({
  /** All settings of the type are set. */
  complete: z.boolean(),
  options: ProviderOptionsViewSchema,
  providerData: ProviderDataSchema,
});
export type ProviderView = z.infer<typeof ProviderViewSchema>;

/**
 * Body of POST /api/admin/providers. `type` is any non-empty string: a type outside
 * ProviderTypeSchema gets VALIDATION_FAILED with reason `unknown_type` from the service.
 */
export const CreateProviderBodySchema = z.object({
  type: z.string().min(1),
  name: ProviderNameSchema,
  options: ProviderOptionsInputSchema.optional(),
});
export type CreateProviderBody = z.infer<typeof CreateProviderBodySchema>;

/** Body of PATCH /api/admin/providers/:id. The type never changes. */
export const UpdateProviderBodySchema = z.object({
  name: ProviderNameSchema.optional(),
  enabled: z.boolean().optional(),
  options: ProviderOptionsInputSchema.optional(),
});
export type UpdateProviderBody = z.infer<typeof UpdateProviderBodySchema>;

// ---------- Admin: sign-in settings ----------

export const IDLE_MINUTES_MIN = 15;
export const IDLE_MINUTES_MAX = 1440;
export const ABSOLUTE_MINUTES_MIN = 60;
export const ABSOLUTE_MINUTES_MAX = 43200;

/** Public address without `/api`: `https://…` or `http://localhost…`, no path. */
export const PublicUrlSchema = z.string().refine(isPublicUrl, {
  message: 'publicUrl must be https:// or http://localhost, without a path',
});

/** `https`, or `http` only on `localhost` (development): the rule for the public address and an issuer. */
export function isHttpsOrLocalhost(url: URL): boolean {
  return (
    url.protocol === 'https:' ||
    (url.protocol === 'http:' && url.hostname === 'localhost')
  );
}

function isPublicUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  const noPath =
    url.pathname === '/' && !value.endsWith('/') && !url.search && !url.hash;
  return isHttpsOrLocalhost(url) && noPath && !url.username && !url.password;
}

const sessionLimitsFields = {
  publicUrl: PublicUrlSchema.nullable(),
  idleMinutes: z.number().int().min(IDLE_MINUTES_MIN).max(IDLE_MINUTES_MAX),
  absoluteMinutes: z
    .number()
    .int()
    .min(ABSOLUTE_MINUTES_MIN)
    .max(ABSOLUTE_MINUTES_MAX),
};

const idleNotAboveAbsolute = {
  check: (settings: { idleMinutes: number; absoluteMinutes: number }) =>
    settings.idleMinutes <= settings.absoluteMinutes,
  params: {
    message: 'idleMinutes must not exceed absoluteMinutes',
    path: ['idleMinutes'],
  },
};

/** Response of GET/PUT /api/admin/settings/sign-in. `updatedAt: null` while the defaults stand. */
export const SignInSettingsSchema = z
  .object({ ...sessionLimitsFields, updatedAt: z.iso.datetime().nullable() })
  .refine(idleNotAboveAbsolute.check, idleNotAboveAbsolute.params);
export type SignInSettings = z.infer<typeof SignInSettingsSchema>;

/** Body of PUT /api/admin/settings/sign-in. `publicUrl: null` = the address is not saved yet. */
export const UpdateSignInSettingsBodySchema = z
  .object(sessionLimitsFields)
  .refine(idleNotAboveAbsolute.check, idleNotAboveAbsolute.params);
export type UpdateSignInSettingsBody = z.infer<
  typeof UpdateSignInSettingsBodySchema
>;

/** A backslash or a control character: browsers read `/\host` and `/<tab>/host` as `//host`. */
function isAmbiguous(character: string): boolean {
  const code = character.charCodeAt(0);
  return character === '\\' || code < 0x20 || code === 0x7f;
}

/**
 * The web path to return to after sign-in (design Contract Definitions): a path that starts with exactly
 * one `/`; anything else, a missing value included, becomes `/`, so the redirect never leaves the web.
 * The one definition for the API and the web.
 */
export function nextPath(next: unknown): string {
  if (
    typeof next !== 'string' ||
    !next.startsWith('/') ||
    next.startsWith('//') ||
    Array.from(next).some(isAmbiguous)
  )
    return '/';
  return next;
}
