import { z } from 'zod';

import type { CliComputer, McpConnectTarget } from '@overture-os/client';
import type {
  CliChange,
  CliExecutor,
  CliState,
  CurrentUser,
  FileSummary,
  PlaceFolder,
  PreparedPlace,
  ProjectPreferences,
} from '@overture-os/contracts';
import type { ProjectFileChoice, ProjectOnComputer } from '@overture-os/ui';

/** The window marks an upload with an id of its own; the main process takes the mark off before the request leaves. */
export const UPLOAD_ID_HEADER = 'x-upload-id';

export const UnsavedChangesPromptSchema = z.object({
  title: z.string(),
  message: z.string(),
  stay: z.string(),
  leave: z.string(),
});

export const AttentionSchema = z.object({
  count: z.number().int().nonnegative(),
  /** Read aloud instead of the dot. */
  label: z.string(),
});

export const NotificationSchema = z.object({
  /** The conversation's id or the page's address; Windows accepts no longer one. */
  key: z.string().min(1).max(64),
  title: z.string().min(1).max(200),
  body: z.string().max(1000),
});

export type DesktopSession =
  | { status: 'signed-in'; user: CurrentUser }
  /** `expired` — the server ended the session; false — the employee signed out. */
  | { status: 'signed-out'; expired: boolean }
  | { status: 'reconnecting' };

/** What the window cannot do itself: the sign-in and the employee's computer. Every other request goes to the server. */
export type DesktopActions = {
  setUnsavedChangesPrompt: (
    prompt: z.infer<typeof UnsavedChangesPromptSchema>,
  ) => Promise<void>;
  beginMcpConnect: (
    target: McpConnectTarget,
  ) => Promise<'connected' | 'failed' | 'cancelled'>;
  cancelMcpConnect: (target: McpConnectTarget) => Promise<void>;
  currentUser: () => Promise<CurrentUser | null>;
  signIn: () => Promise<CurrentUser | null>;
  cancelSignIn: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Opens a page of the company's server by its path, or a full address, outside the app. */
  openInBrowser: (target: string) => Promise<void>;
  focusWindow: () => Promise<void>;
  /** Replaces the shown notification with the same key. Windows may still forbid showing it. */
  showNotification: (
    notification: z.infer<typeof NotificationSchema>,
  ) => Promise<void>;
  closeNotification: (key: string) => Promise<void>;
  /** The dot on the taskbar icon while `count` is above zero. */
  setAttention: (attention: z.infer<typeof AttentionSchema>) => Promise<void>;
  /** What this computer keeps of the project for the signed-in employee. */
  readProject: (projectId: string) => Promise<ProjectOnComputer>;
  /** Opens the system's window for a folder of a conversation outside projects; `null` — closed without a choice. */
  chooseFolder: () => Promise<string | null>;
  /** Opens the system's window; `null` — closed without a choice, and the folder stays. */
  chooseProjectFolder: (projectId: string) => Promise<string | null>;
  /** Opens the system's window in the project's folder; the file itself is not read. */
  chooseProjectFile: (projectId: string) => Promise<ProjectFileChoice>;
  saveProjectSidebar: (
    projectId: string,
    change: ProjectPreferences,
  ) => Promise<void>;
  /** What is known of the CLI on this computer now; `checking` — `checkCli` tells when the answer is there. */
  cliState: (executor: CliExecutor) => Promise<CliState>;
  /** Checks the CLI again, or waits for the check that already runs. */
  checkCli: (executor: CliExecutor) => Promise<CliState>;
  /**
   * Remembers the folder of a conversation with a CLI and downloads its files; called before every message or decision
   * that has files. After the first turn the folder stays, whatever `source` says.
   */
  preparePlace: (
    placeId: string,
    source: PlaceFolder,
    files: FileSummary[],
  ) => Promise<PreparedPlace>;
  /** The folder of the conversation to show; `null` — it is not kept on this computer. */
  placeOf: (placeId: string) => Promise<string | null>;
  openCli: CliComputer['open'];
  sendCli: CliComputer['send'];
  interruptCli: CliComputer['interrupt'];
  compactCli: CliComputer['compact'];
  decideCli: CliComputer['decide'];
  chooseCli: CliComputer['choose'];
  sendHeldCli: CliComputer['sendHeld'];
  deleteHeldCli: CliComputer['deleteHeld'];
};

export type Desktop = DesktopActions & {
  /** Changes of every conversation with a CLI this computer leads. */
  onCliChange(listener: (change: CliChange) => void): () => void;
  onNotificationClick(listener: (key: string) => void): () => void;
  onSession(listener: (state: DesktopSession) => void): () => void;
  /** The share of an upload's body sent to the server, 0–100: the page itself sees only the way to this process. */
  onUploadProgress(
    listener: (uploadId: string, percent: number) => void,
  ): () => void;
};

export type Reply<T> = { ok: true; value: T } | { ok: false; message: string };

declare global {
  interface Window {
    desktop: Desktop;
  }
}
