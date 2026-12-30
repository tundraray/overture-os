import type {
  CliAnswer,
  CliAnswerResult,
  CliTurn,
  CliTurnEvents,
  CliTurnResult,
} from '@overture-os/contracts';

import type { DesktopAddress } from '../apps/local-actions';

/**
 * What became of a batch of events: accepted through this number; `invalid` — an event is missing, and the turn is
 * ended; `detached` — the step no longer writes for the turn.
 */
export type CliBatchEnd =
  { readonly accepted: number } | 'invalid' | 'detached';

/** A step attached to a turn: the command it holds open and the receiver of the turn's events. */
export interface CliAttachment {
  readonly address: DesktopAddress;
  /** With `start` it starts the turn; without it the step attaches to the one that runs. */
  readonly turn: CliTurn;
  /** How long the step can stay attached. */
  readonly waitMs: number;
  /** Aborted when the step leaves the turn; the turn itself goes on. */
  readonly signal: AbortSignal;
  /** Takes the next events; resolves once they are stored. */
  accept(batch: CliTurnEvents): Promise<CliBatchEnd>;
  /** The computer sent a batch the contract does not allow: ends the turn. */
  reject(): Promise<void>;
}

/**
 * How an attachment ended: the answer of the desktop app; `offline` — there was no computer to send the command to;
 * `detached` — it was sent, and the connection, the time or the step's signal ended the wait.
 */
export type CliAttachmentEnd =
  | CliTurnResult
  | { readonly status: 'offline' }
  | { readonly status: 'detached' };

/** The CLI turns on the users' computers as the agents see them; the upper part provides it as `CLI_TURNS`. */
export interface CliTurns {
  /** Sends the command once and hands the events of the turn to the attachment until it ends. */
  attach(attachment: CliAttachment): Promise<CliAttachmentEnd>;
  /** Answers a request of the CLI; `undelivered` — the computer gave no answer, and the request may still be open. */
  answer(
    address: DesktopAddress,
    answer: CliAnswer,
    signal: AbortSignal,
  ): Promise<CliAnswerResult | 'undelivered'>;
  /** Resolves when the computer is connected, or when the signal is aborted. */
  untilConnected(address: DesktopAddress, signal: AbortSignal): Promise<void>;
}
