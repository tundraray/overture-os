import type { CurrentUser } from '@overture-os/contracts';
import { ACCOUNT_PATH, notificationsPath } from '@/lib/shell-route';

/** The key of an entry's title and text under `shell.whatsNew.entries` in both catalogues. */
export type NewsEntryKey =
  | 'besideConversation'
  | 'firstRunTour'
  | 'notificationCentre'
  | 'personalTokens';

/**
 * An entry of "What's new" (news-and-tour, Terms): it ships with the web build; the server keeps only the id of the
 * newest one the employee has seen.
 */
export type NewsEntry = {
  /** Stable: the server stores it as `newsSeenId`. */
  id: string;
  /** The release day, `YYYY-MM-DD`. */
  date: string;
  key: NewsEntryKey;
  /** Where "Try it" leads; an entry without it has no link (DC-2). */
  href?: string;
};

/** Newest first. An entry is never removed: its id may be someone's `newsSeenId` (KD-4). */
export const NEWS_ENTRIES: readonly NewsEntry[] = [
  { id: 'beside-conversation', date: '2026-12-06', key: 'besideConversation' },
  { id: 'first-run-tour', date: '2026-12-06', key: 'firstRunTour' },
  {
    id: 'notification-centre',
    date: '2026-12-06',
    key: 'notificationCentre',
    href: notificationsPath(),
  },
  {
    id: 'personal-mcp-tokens',
    date: '2026-12-06',
    key: 'personalTokens',
    href: ACCOUNT_PATH,
  },
];

/** The window shows the last twenty entries; older ones neither show nor light the dot (AC-25.3, Invariant 5). */
export const NEWS_LIMIT = 20;

/** The entries the window shows: the newest {@link NEWS_LIMIT}. */
export function recentEntries(
  entries: readonly NewsEntry[],
): readonly NewsEntry[] {
  return entries.slice(0, NEWS_LIMIT);
}

/**
 * KD-4: the recent entries above `newsSeenId` released no earlier than the local day the employee was created. Without
 * `newsSeenId`, or when its entry is no longer among them, every recent entry from that day on is unseen (AC-25.5).
 */
export function unseenEntries(
  entries: readonly NewsEntry[],
  user: Pick<CurrentUser, 'createdAt' | 'newsSeenId'>,
): NewsEntry[] {
  const recent = recentEntries(entries);
  const seen = recent.findIndex((entry) => entry.id === user.newsSeenId);
  const created = new Date(user.createdAt);
  // The release day is a calendar day, so the creation day is the one on the employee's own calendar.
  const createdDay = [
    created.getFullYear(),
    String(created.getMonth() + 1).padStart(2, '0'),
    String(created.getDate()).padStart(2, '0'),
  ].join('-');
  return (seen === -1 ? recent : recent.slice(0, seen)).filter(
    (entry) => entry.date >= createdDay,
  );
}
