import { randomUUID } from 'node:crypto';

import type { Logger } from '@overture-os/common';
import type {
  CliChange,
  CliConversation,
  CliStopResult,
  DesktopCommandResult,
} from '@overture-os/contracts';

import type { AskServer } from '../command-channel';

import { CLI_ADAPTERS } from './adapters';
import {
  openConversation,
  type Conversation,
  type ServerWords,
} from './conversation';

/** The conversations with the CLIs this computer leads, all of one employee. */
export function createConversations(
  tellWindow: (change: CliChange) => void,
  logger: Logger,
) {
  let led = new Map<string, Conversation>();
  let owner: string | undefined;
  /** Settles when no program of the employees before `owner` is left. */
  let entered: Promise<unknown> = Promise.resolve();
  /** Names these conversations to the server: what one run has not sent is lost for the next one. */
  let runId = randomUUID();
  /** Present while the server hears this app in the session of `owner`. */
  let server: AskServer | undefined;

  const send: AskServer = async (path, init) => {
    if (!server) throw new Error('The server is not connected');

    return server(path, init);
  };

  /** Takes the conversations away: the next ones are another run. */
  function release(): Conversation[] {
    const released = [...led.values()];
    led = new Map();
    runId = randomUUID();
    return released;
  }

  /** The conversation as it is led, or from now on. */
  function lead(conversation: CliConversation): Conversation {
    const { conversationId, executor } = conversation;
    const known = led.get(conversationId);
    if (known) {
      known.learn(conversation);
      return known;
    }
    if (owner === undefined) throw new Error('The employee has signed out');

    const userId = owner;

    const opened = openConversation({
      conversation,
      adapter: CLI_ADAPTERS[executor],
      userId,
      runId,
      send,
      tell: (change) => {
        // The window of the next employee learns nothing of this one.
        if (owner === undefined || owner === userId) tellWindow(change);
      },
      onClosed: () => {
        // Until its program has ended, the closing app still waits for it here.
        void opened.drop().then(() => led.delete(conversationId));
      },
      logger: logger.child({ conversationId, executor }),
    });

    led.set(conversationId, opened);
    return opened;
  }

  return {
    runId: () => runId,
    lead,
    find: (conversationId: string) => led.get(conversationId),
    /** The employee works in the app. Settles when no program of another one is left. */
    enter(userId: string): Promise<unknown> {
      if (owner !== userId) {
        owner = userId;

        entered = Promise.all([
          entered,
          ...release().map((conversation) => conversation.drop()),
        ]);
      }

      return entered;
    },
    /** The server hears this app. */
    connect(ask: AskServer): void {
      server = ask;
      for (const conversation of led.values()) conversation.connect();
    },
    /** Nothing is sent until the next `connect`; the programs work on. */
    disconnect(): void {
      server = undefined;
    },
    /** Gives the program words of the server; answers when the server has accepted the event about them. */
    async take(
      words: ServerWords,
      signal: AbortSignal,
    ): Promise<DesktopCommandResult> {
      const value = await lead(words.conversation).take(words, signal);

      return value === 'refused'
        ? {
            outcome: 'tool_error',
            text: 'The server no longer waits for this message.',
          }
        : { outcome: 'success', value };
    },
    stop: (conversationId: string): CliStopResult =>
      led.get(conversationId)?.stop() ?? 'idle',
    /** Ends every program and gives the server a short time to take the last events. Nothing starts until `enter`. */
    async close(): Promise<void> {
      owner = undefined;
      await Promise.all(release().map((conversation) => conversation.close()));
    },
  };
}

export type Conversations = ReturnType<typeof createConversations>;
