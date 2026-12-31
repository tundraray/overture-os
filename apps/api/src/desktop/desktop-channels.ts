import { EventEmitter } from 'node:events';
import {
  Injectable,
  type BeforeApplicationShutdown,
  type MessageEvent,
} from '@nestjs/common';
import { Observable, type Subscriber } from 'rxjs';

import type { DesktopAddress } from '@overture-os/agents';
import type {
  DesktopCommand,
  DesktopCommandResult,
  DesktopEvent,
} from '@overture-os/contracts';

import { httpError } from '../common/api-error';

/** How often a channel gets a `ping`: the desktop app closes one that stays silent. */
const PING_MS = 20_000;

/**
 * How a command ended: the app's answer; `offline` — there was no channel to send it to; `connection_lost` — it was
 * sent and its answer is no longer waited for.
 */
export type CommandEnd =
  | DesktopCommandResult
  | { readonly outcome: 'offline' }
  | { readonly outcome: 'connection_lost' };

const CONNECTION_LOST: CommandEnd = { outcome: 'connection_lost' };

/** The open stream of one installation and the commands sent to it, each with the end of its wait. */
interface Channel {
  readonly subscriber: Subscriber<MessageEvent>;
  readonly waiting: Map<string, (end: CommandEnd) => void>;
}

const keyOf = ({ ownerId, installationId }: DesktopAddress): string =>
  `${ownerId}:${installationId}`;

const tell = ({ subscriber }: Channel, event: DesktopEvent): void =>
  subscriber.next(event);

/**
 * The streams the desktop apps hold open to take commands, one for a user's installation, and the commands that wait
 * for an answer. Both live in memory. A command is written once and closes once: by its answer, by the end of its
 * stream, by its caller or by its time. The kinds of commands and what their answers mean belong to the callers.
 */
@Injectable()
export class DesktopChannels implements BeforeApplicationShutdown {
  private readonly channels = new Map<string, Channel>();
  /** Tells by the channel's key that it was opened, however many conversations wait for one computer. */
  private readonly openings = new EventEmitter().setMaxListeners(0);
  private stopped = false;

  beforeApplicationShutdown(): void {
    this.stopped = true;

    for (const { subscriber } of Array.from(this.channels.values())) {
      subscriber.complete();
    }
  }

  /** The stream of an installation; the one it had before closes with its commands. */
  open(address: DesktopAddress): Observable<MessageEvent> {
    const key = keyOf(address);
    return new Observable<MessageEvent>((subscriber) => {
      if (this.stopped) {
        subscriber.complete();
        return undefined;
      }

      this.channels.get(key)?.subscriber.complete();
      const channel: Channel = { subscriber, waiting: new Map() };
      this.channels.set(key, channel);
      tell(channel, { type: 'ready', data: {} });
      this.openings.emit(key);

      const ping = setInterval(
        () => tell(channel, { type: 'ping', data: {} }),
        PING_MS,
      );

      return () => {
        clearInterval(ping);
        if (this.channels.get(key) === channel) this.channels.delete(key);

        for (const close of Array.from(channel.waiting.values())) {
          close(CONNECTION_LOST);
        }
      };
    });
  }

  isOpen(address: DesktopAddress): boolean {
    return this.channels.has(keyOf(address));
  }

  /** Resolves when the installation has a stream, or when the signal is aborted. */
  opened(address: DesktopAddress, signal: AbortSignal): Promise<void> {
    if (this.isOpen(address) || signal.aborted) return Promise.resolve();

    const key = keyOf(address);
    return new Promise((resolve) => {
      const done = () => {
        this.openings.off(key, done);
        signal.removeEventListener('abort', done);
        resolve();
      };

      this.openings.on(key, done);
      signal.addEventListener('abort', done);
    });
  }

  /** Writes the command and waits for its end, at most `waitMs`; an aborted `signal` ends the wait at once. */
  send(
    address: DesktopAddress,
    command: DesktopCommand,
    { waitMs, signal }: { waitMs: number; signal?: AbortSignal },
  ): Promise<CommandEnd> {
    const channel = this.channels.get(keyOf(address));
    if (channel === undefined) return Promise.resolve({ outcome: 'offline' });
    if (signal?.aborted) return Promise.resolve(CONNECTION_LOST);

    const { commandId } = command;
    return new Promise((resolve) => {
      const close = (end: CommandEnd) => {
        channel.waiting.delete(commandId);
        clearTimeout(timer);
        signal?.removeEventListener('abort', giveUp);
        resolve(end);
      };

      const giveUp = () => {
        close(CONNECTION_LOST);
        tell(channel, { type: 'stop', data: { commandId } });
      };

      const timer = setTimeout(giveUp, waitMs);
      signal?.addEventListener('abort', giveUp);
      channel.waiting.set(commandId, close);
      tell(channel, { type: 'command', data: command });
    });
  }

  /** The answer of the installation the command was sent to; 404 when the command is closed or another's. */
  answer(
    address: DesktopAddress,
    commandId: string,
    result: DesktopCommandResult,
  ): void {
    const close = this.channels.get(keyOf(address))?.waiting.get(commandId);
    if (close === undefined) throw httpError('COMMAND_NOT_FOUND');

    close(result);
  }
}
