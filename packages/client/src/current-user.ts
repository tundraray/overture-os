import { createStore, type StoreApi } from 'zustand/vanilla';

import type {
  CurrentUser,
  Language,
  NotificationLevel,
  ThemeId,
} from '@overture-os/contracts';

import { describeApiError } from './api-request';

/** `user` is `null` while the user is not read yet. */
export type CurrentUserState = { user: CurrentUser | null };

export type CurrentUserStore = StoreApi<CurrentUserState> & {
  /** Reads `GET /api/auth/me` on the first call; later calls do nothing (one read per page load). */
  load: () => void;
  /** Whether the conversation is the user's own with the assistant; waits for the user's read, a failed one answers no. */
  isAssistant: (threadId: string) => Promise<boolean>;
  /**
   * The API answered 403 `ADMIN_REQUIRED`: the read user loses `isAdmin`. Idempotent, because several
   * requests in flight may get the 403 at once.
   */
  revokeAdmin: () => void;
  /** The API confirmed the user's interface language: the read user carries it from now on. */
  setLanguage: (language: Language) => void;
  /** The API confirmed the user's default notification level (live-feed FR-10). */
  setNotificationLevel: (level: NotificationLevel) => void;
  /** The API saved the user's own theme; null — as in the organisation (theming KD-1). */
  setTheme: (theme: ThemeId | null) => void;
  /** The API saved the assistant's name; null — the default one. */
  setAssistantName: (name: string | null) => void;
  /** The API saved the organisation's theme (theming Flow 4). */
  setOrganizationTheme: (organizationTheme: ThemeId) => void;
  /** The user opened "What's new" up to this entry: the dot goes out at once, before the API answers (KD-3). */
  setNewsSeen: (newsSeenId: string) => void;
  /** The user closed the tour that opened itself: it does not open itself again in this tab (Invariant 3). */
  setTourDone: () => void;
};

type CurrentUserDeps = {
  read: () => Promise<CurrentUser>;
  logger: {
    warn(message: string, fields: Record<string, unknown>): void;
  };
};

export function createCurrentUserStore({
  read,
  logger,
}: CurrentUserDeps): CurrentUserStore {
  const state = createStore<CurrentUserState>()(() => ({ user: null }));
  let reading: Promise<void> | undefined;

  // A 401 has already sent the tab to /login through the unauthorized handler; any other failure
  // leaves the block in its skeleton until the next page load.
  const load = (): Promise<void> =>
    (reading ??= read().then(
      (user) => state.setState({ user }),
      (error: unknown) =>
        logger.warn('current user read failed', describeApiError(error)),
    ));

  /** Changes fields of the read user; nothing while he is not read. */
  const change = (patch: (user: CurrentUser) => Partial<CurrentUser>): void => {
    const { user } = state.getState();
    if (user !== null) state.setState({ user: { ...user, ...patch(user) } });
  };

  return Object.assign(state, {
    load: (): void => void load(),
    isAssistant: async (threadId: string): Promise<boolean> => {
      if (state.getState().user === null) await load();
      return state.getState().user?.assistant.threadId === threadId;
    },
    revokeAdmin: (): void => {
      if (state.getState().user?.isAdmin) change(() => ({ isAdmin: false }));
    },
    setLanguage: (language: Language): void => change(() => ({ language })),
    setNotificationLevel: (notificationLevel: NotificationLevel): void =>
      change(() => ({ notificationLevel })),
    setTheme: (theme: ThemeId | null): void => change(() => ({ theme })),
    setAssistantName: (name: string | null): void =>
      change(({ assistant }) => ({ assistant: { ...assistant, name } })),
    setOrganizationTheme: (organizationTheme: ThemeId): void =>
      change(() => ({ organizationTheme })),
    setNewsSeen: (newsSeenId: string): void => change(() => ({ newsSeenId })),
    setTourDone: (): void => change(() => ({ tourDone: true })),
  });
}

/** The theme the interface is drawn in: the user's own, without it the organisation's (theming, Terms). */
export const effectiveTheme = ({
  theme,
  organizationTheme,
}: Pick<CurrentUser, 'theme' | 'organizationTheme'>): ThemeId =>
  theme ?? organizationTheme;
