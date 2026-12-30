import type {
  DesktopCommandResult,
  DesktopRefusalReason,
} from '@overture-os/contracts';

/** Why an action does not run on a computer: what its desktop app says, or that the app is not connected. */
export type LocalRefusalReason = DesktopRefusalReason | 'desktop_offline';

/** The computer a call goes to: an installation of the desktop app under the session of this user. */
export interface DesktopAddress {
  readonly ownerId: string;
  readonly installationId: string;
}

/**
 * The folder a local action works in: the project's, or `placeId` — the one of the conversation of a CLI, which
 * may be outside projects.
 */
export type LocalFolder =
  | { readonly projectId: string; readonly placeId?: undefined }
  | { readonly projectId: string | null; readonly placeId: string };

/** One action of a shipped plugin to run on the user's computer. */
export type LocalActionRun = LocalFolder & {
  readonly address: DesktopAddress;
  readonly callId: string;
  readonly action: string;
  readonly args: Record<string, unknown>;
  /** The conversation of the call; `null` — the screen of a new chat. */
  readonly threadId: string | null;
  /** How long the action may work on the computer. */
  readonly timeoutMs: number;
  /** The call is closed: the computer is told to stop. */
  readonly signal: AbortSignal;
};

/**
 * How a run ended. `refused` — the action did not start, `desktop_offline` when there was nobody to send it to.
 * `connection_lost` — it was sent and its answer will not come, so it may have been carried out.
 */
export type LocalActionAnswer =
  | Exclude<DesktopCommandResult, { outcome: 'refused' }>
  | {
      readonly outcome: 'refused';
      readonly reason: LocalRefusalReason;
      /** The missing program of `program_missing`. */
      readonly detail?: string;
    }
  | { readonly outcome: 'connection_lost' };

/** The user's computers as the agents see them; the upper part provides it as `LOCAL_ACTIONS`. */
export interface LocalActions {
  /**
   * Sends the action once and waits for its end. An aborted `signal` ends the wait at once with `connection_lost`,
   * which its caller, already closed, does not read.
   */
  run(run: LocalActionRun): Promise<LocalActionAnswer>;
}
