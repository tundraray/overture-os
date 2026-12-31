'use client';

import {
  createContext,
  useContext,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from 'react';

import type { McpConnectTarget, uploadFile } from '@overture-os/client';
import type {
  CliExecutor,
  CliState,
  FileSummary,
  Language,
  PlaceFolder,
  PreparedPlace,
  ProjectPreferences,
  ThemeId,
} from '@overture-os/contracts';

import type { OfferedAddress } from './address-confirm';

export type AppNotification = {
  /** The conversation's id or the page's path: a new notification replaces the shown one with the same key. */
  key: string;
  title: string;
  body: string;
};

/** The system's notifications as the app shows them; the object stays the same between renders. */
export type AppNotifications = {
  permission: () => NotificationPermission;
  show: (notification: AppNotification) => Promise<void>;
  /** Does nothing when no notification with this key is shown. */
  close: (key: string) => void;
  /** Tells the key of a clicked notification; the returned function stops it. */
  onClick: (listener: (key: string) => void) => () => void;
};

/** What the employee's computer keeps of a project for him alone. */
export type ProjectOnComputer = {
  /** The project's folder; the path never leaves the computer. */
  folder: string | null;
  sidebar: ProjectPreferences;
};

/** The file the employee picked for the conversation. */
export type ProjectFileChoice =
  /** The path is relative to the project's folder, its parts divided by `/`. */
  | { status: 'chosen'; path: string }
  | { status: 'cancelled' }
  | { status: 'outside' };

export type ProjectsOnComputer = {
  read: (projectId: string) => Promise<ProjectOnComputer>;
  /** Opens the system's window; `null` — closed without a choice, and the folder stays. */
  chooseFolder: (projectId: string) => Promise<string | null>;
  /** Opens the system's window in the project's folder; the file itself is not read. */
  chooseFile: (projectId: string) => Promise<ProjectFileChoice>;
  /** The settings left out stay as they were. */
  saveSidebar: (projectId: string, change: ProjectPreferences) => Promise<void>;
};

/** The CLIs of the employee's computer and the folders their conversations work in. */
export type CliOnComputer = {
  /** What is known of the CLI now; `checking` — `check` tells when the answer is there. */
  state: (executor: CliExecutor) => Promise<CliState>;
  /** Checks the CLI again, or waits for the check that already runs. */
  check: (executor: CliExecutor) => Promise<CliState>;
  /** Opens the system's window for a folder outside projects; `null` — closed without a choice. */
  chooseFolder: () => Promise<string | null>;
  /** Remembers the folder of a conversation and downloads the files of its message. */
  preparePlace: (
    placeId: string,
    source: PlaceFolder,
    files: FileSummary[],
  ) => Promise<PreparedPlace>;
  /** The folder of a conversation; `null` — it is not kept on this computer. */
  placeOf: (placeId: string) => Promise<string | null>;
};

/** The app's logger, as the shared code writes to it. */
export type AppLogger = Record<
  'info' | 'warn' | 'error',
  (message: string, fields?: Record<string, unknown>) => void
>;

export type AppLinkProps = Omit<ComponentProps<'a'>, 'href'> & {
  href: string;
  /** Runs before a plain click navigates; `preventDefault` stops it. A click that opens a new tab does not run it. */
  onNavigate?: (event: { preventDefault: () => void }) => void;
};

/** An OAuth sign-in from the card or from "My access": a page that takes the tab, or a sign-in beside the app that can be cancelled. */
export type McpSignIn =
  | { href: string; failed: boolean; onSignIn?: () => void }
  | {
      begin: () => Promise<void>;
      pending: boolean;
      failed: boolean;
      cancel: () => void;
    };

/** What the shared shell takes from the app it runs in, where a browser tab and a Desktop window differ. */
export type AppPlatform = {
  /** The path of the screen on view, without the query and the hash. A hook: the screen follows it. */
  usePath: () => string;
  /** The query of the screen's address. A hook: the screen follows it. In Web only a section's screen reads it. */
  useSearch: () => URLSearchParams;
  /** The full address of the screen on view now: the path with the query and the hash. A new function tells the shell to read it again. */
  address: () => string;
  /** Gives the screen on view another address; nothing navigates. */
  replaceAddress: (address: string) => void;
  /** Goes to an address of the site; `replace` puts it in place of the current one in the history. */
  navigate: (address: string, options?: { replace?: boolean }) => void;
  /** Whether an address of the site takes the place of the screen on view; any other opens in the browser beside it. */
  opensHere: (address: string) => boolean;
  /** A link to an address of the site. */
  Link: ComponentType<AppLinkProps>;
  /** The screen of a section, any path but a conversation's, the archive's and the notification centre's. */
  SectionScreen: ComponentType<{ path: string }>;
  /** Tells the app the name of the screen on view once it is known; `undefined` leaves the name the app has. */
  useScreenTitle: (name: string | undefined) => void;
  /** Draws the whole app in a language; the choice is already saved. */
  applyLanguage: (language: Language) => void;
  /** Paints the whole app at once and keeps the theme for the next start; saving the choice is the caller's. */
  applyTheme: (theme: ThemeId) => void;
  /** Opens a web page or a letter outside the app. */
  openExternal: (address: OfferedAddress) => void | Promise<void>;
  /** The server no longer accepts the session, with its error code when it gave one. */
  onSessionEnd: (code: string | undefined) => void;
  /** Ends the session and leaves for the sign-in screen; rejects when the server did not end it. */
  signOut: () => Promise<void>;
  /** Whether the person sees the app now: a visible browser tab, a focused window. Only notifications depend on it. */
  isInView: () => boolean;
  notifications: AppNotifications;
  /** Whether the person turns notifications on in the app, so the tour offers it; otherwise Windows alone allows them. */
  canEnableNotifications: boolean;
  /** Brings the tab or the window forward. */
  focusWindow: () => void;
  /** Marks the app's icon while decisions wait for the person. */
  AttentionMark: ComponentType<{ count: number }>;
  /** Stands around the waiting cards of a conversation and receives the outcome of an MCP sign-in that left the page. */
  McpReturnScope: ComponentType<{ children: ReactNode }>;
  /** The sign-in to an MCP server from its waiting card or its row on "My access". */
  useMcpSignIn: (target: McpConnectTarget) => McpSignIn;
  uploadFile: (
    input: Omit<Parameters<typeof uploadFile>[0], 'headers'>,
  ) => ReturnType<typeof uploadFile>;
  /** Absent in a browser, which has no folders and keeps no settings of a project apart. */
  projectsOnComputer?: ProjectsOnComputer;
  /** Absent in a browser, which starts no program of the computer. */
  cliOnComputer?: CliOnComputer;
  /** The page that takes an `inline-vis` document where the app's content policy forbids one written into the frame. */
  visualizationFrame?: string;
  logger: AppLogger;
};

export const AppPlatformContext = createContext<AppPlatform | null>(null);

export function useAppPlatform(): AppPlatform {
  const platform = useContext(AppPlatformContext);
  if (platform === null) {
    throw new Error('The shared shell needs its app platform.');
  }

  return platform;
}

export const useLogger = (): AppLogger => useAppPlatform().logger;

export const useAppPath = (): string => useAppPlatform().usePath();

export function AppLink(props: AppLinkProps) {
  const { Link } = useAppPlatform();
  return <Link {...props} />;
}
