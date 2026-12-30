import type { Request } from 'express';

import type {
  CurrentUser,
  Language,
  NotificationLevel,
  SessionSource,
  ThemeId,
} from '@overture-os/contracts';

/** The user of a request with a live session, put into `req.user` by `SessionGuard` (KD-3). */
export interface AuthUser {
  /** `identity_users.id`, a server-issued UUID; the owner columns hold the same value. */
  id: string;
  email: string;
  /** Empty string when there is no name. */
  name: string;
  /** The personal mark or a role with the admin right, as of this request. */
  isAdmin: boolean;
  /** A role with the right to train own agents, as of this request (KD-8). */
  trainOwn: boolean;
  /** A role with the right to train any agent, as of this request (KD-8). */
  trainAny: boolean;
  /** A role with the right to lead plugins, as of this request (plugins KD-7). */
  managePlugins: boolean;
  /** A local account: it has a password (`CurrentUser.hasPassword`). */
  hasPassword: boolean;
  /** The chosen interface language, or null while there is no choice (`CurrentUser.language`). */
  language: Language | null;
  /** The own colour theme, or null while the user follows the organisation's (`CurrentUser.theme`). */
  theme: ThemeId | null;
  /** The user's default notification level (`CurrentUser.notificationLevel`). */
  notificationLevel: NotificationLevel;
  /** The browser's IANA time zone, or null until the web reports it (`CurrentUser.timeZone`). */
  timeZone: string | null;
  /** When the user was created (news-and-tour KD-2). */
  createdAt: Date;
  /** Id of the newest "What's new" entry the user has seen, or null. */
  newsSeenId: string | null;
  /** The user finished or skipped the first-run tour. */
  tourDone: boolean;
  /** The permanent assistant conversation and the name the user gave it (`CurrentUser.assistant`). */
  assistant: CurrentUser['assistant'];
  sessionId: string;
  sessionSource: SessionSource;
  /** The installation of the desktop app that opened the session, or null for the web; no answer to a client holds it. */
  installationId: string | null;
}

export type AuthedRequest = Request & { user: AuthUser };
