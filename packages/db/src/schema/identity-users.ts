import {
  boolean,
  check,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import {
  LanguageSchema,
  NotificationLevelSchema,
  ThemeIdSchema,
  UserStatusSchema,
} from '@overture-os/contracts';

import { app } from './app';
import { createdAt, externalText, isOneOf } from './helpers';

export const identityUsers = app.table(
  'identity_users',
  {
    /** Issued by the server, never taken from a provider (Invariant 3). */
    id: uuid('id').primaryKey().defaultRandom(),
    email: externalText('email').notNull(),
    /** Empty string when there is no name. */
    name: externalText('name').notNull().default(''),
    /** Login of a local account; null for provider-only accounts. */
    login: externalText('login'),
    /** argon2id hash with its parameters; null for provider-only accounts. */
    passwordHash: text('password_hash'),
    status: text('status').notNull().default(UserStatusSchema.enum.active),
    /** Personal admin right, besides admin roles. */
    isAdmin: boolean('is_admin').notNull().default(false),
    lastSignInAt: timestamp('last_sign_in_at', { withTimezone: true }),
    /** The chosen interface language; null while the user has not chosen one (i18n KD-4). */
    language: text('language'),
    /** The user's own colour theme; null — as in the organisation (theming design-preference.md, KD-1). */
    theme: text('theme'),
    /** The user's default notification level (live-feed design-server.md, KD-7). */
    notificationLevel: text('notification_level')
      .notNull()
      .default(NotificationLevelSchema.enum.all),
    /** The user's personal instruction, read by every step of their tasks; empty — none (agent-guidance KD-4). */
    instructions: externalText('instructions').notNull().default(''),
    /** The browser's IANA time zone; null until the web reports it. Checked on write (turn-context KD-1). */
    timeZone: text('time_zone'),
    /** Id of the newest "What's new" entry the user has seen; null until the window was opened (news-and-tour KD-1). */
    newsSeenId: text('news_seen_id'),
    /** When the user finished or skipped the first-run tour; null — not yet (news-and-tour KD-1). */
    tourDoneAt: timestamp('tour_done_at', { withTimezone: true }),
    /**
     * Id of the user's permanent assistant conversation. No foreign key: the id is issued before its row, the
     * conversation appears with the first message.
     */
    assistantThreadId: uuid('assistant_thread_id').notNull().defaultRandom(),
    /** The name the user gave the assistant; null — the default one in the language of the interface. */
    assistantName: externalText('assistant_name'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('identity_users_email_idx').on(t.email),
    uniqueIndex('identity_users_login_idx').on(t.login),
    uniqueIndex('identity_users_assistant_thread_id_idx').on(
      t.assistantThreadId,
    ),
    check(
      'identity_users_status_check',
      isOneOf(t.status, UserStatusSchema.options),
    ),
    check(
      'identity_users_language_check',
      isOneOf(t.language, LanguageSchema.options),
    ),
    check(
      'identity_users_theme_check',
      isOneOf(t.theme, ThemeIdSchema.options),
    ),
    check(
      'identity_users_notification_level_check',
      isOneOf(t.notificationLevel, NotificationLevelSchema.options),
    ),
  ],
);
