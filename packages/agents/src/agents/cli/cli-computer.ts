import type { DesktopCommand, PreparedPlace } from '@overture-os/contracts';

import type { DesktopAddress } from '../../plugin-actions';

/** Words for a CLI on the user's computer, as the command gives them. */
export type CliWords = Omit<
  Extract<Extract<DesktopCommand, { kind: 'cli' }>['body'], { do: 'message' }>,
  'do'
>;

/** What the computer did with the words; `desktop_offline` — it is not connected or gave no answer. */
export type WordsEnd =
  PreparedPlace | { readonly status: 'desktop_offline' | 'desktop_outdated' };

/** The CLIs on the users' computers as the agents see them; the upper part provides it as `CLI_COMPUTER`. */
export interface CliComputer {
  /** Sends the words once and waits for the answer; `ready` — the computer took them. */
  deliver(
    address: DesktopAddress,
    words: CliWords,
    signal: AbortSignal,
  ): Promise<WordsEnd>;
}
