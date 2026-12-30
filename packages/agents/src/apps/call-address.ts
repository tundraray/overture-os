import { ToolRefusalReasonSchema } from '@overture-os/contracts';

const { desktop_required: desktopRequired, other_desktop: otherDesktop } =
  ToolRefusalReasonSchema.enum;

/** A message of the user by the time it entered the history, and the computer it was written on. */
export interface SentFrom {
  readonly createdAt: Date;
  /** An installation of the desktop app; `null` — the web or a schedule. */
  readonly installationId: string | null;
}

/** Who calls an action that runs on the user's computer. */
export type LocalCaller =
  /** A CLI: the computer it runs on, whatever client the user writes from. */
  | { readonly kind: 'cli'; readonly installationId: string }
  /** An agent: the last message to it and to each agent above it, up to the root conversation. */
  | { readonly kind: 'agent'; readonly lastMessages: readonly SentFrom[] }
  /** A button or the plugin's screen in the client, and the last message to the root conversation. */
  | {
      readonly kind: 'client';
      readonly installationId: string | null;
      readonly lastMessages: readonly SentFrom[];
    }
  /** The answer to a card given in the client: the call already names its computer. */
  | {
      readonly kind: 'card';
      readonly installationId: string | null;
      readonly callInstallationId: string;
    };

/** The computer a call goes to, or why it goes to none. */
export type CallAddress =
  | { readonly kind: 'computer'; readonly installationId: string }
  | {
      readonly kind: 'none';
      readonly reason: typeof desktopRequired | typeof otherDesktop;
    };

const computer = (installationId: string): CallAddress => ({
  kind: 'computer',
  installationId,
});

/** The computer of the latest message; `null` — it came from none, or there is no message. */
export function latestComputer(messages: readonly SentFrom[]): string | null {
  const [latest] = messages.toSorted(
    (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
  );
  return latest?.installationId ?? null;
}

/**
 * The computer a call of a local action goes to. An agent works on the computer of the latest message; the user acts
 * on his own one unless the conversation has moved to another; a card is answered only where its call was made; a CLI
 * acts where it runs.
 */
export function callAddress(caller: LocalCaller): CallAddress {
  switch (caller.kind) {
    case 'cli':
      return computer(caller.installationId);
    case 'agent': {
      const last = latestComputer(caller.lastMessages);
      return last === null
        ? { kind: 'none', reason: desktopRequired }
        : computer(last);
    }
    case 'client': {
      if (caller.installationId === null)
        return { kind: 'none', reason: desktopRequired };
      const last = latestComputer(caller.lastMessages);
      return last === null || last === caller.installationId
        ? computer(caller.installationId)
        : { kind: 'none', reason: otherDesktop };
    }
    case 'card':
      return caller.installationId === caller.callInstallationId
        ? computer(caller.callInstallationId)
        : { kind: 'none', reason: otherDesktop };
  }
}
