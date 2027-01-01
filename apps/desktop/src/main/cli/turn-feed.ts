import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import { requestBody } from '@overture-os/client';
import type { Logger } from '@overture-os/common';
import {
  CliTurnEventsResponseSchema,
  type CliEvent,
  type CliRequest,
  type CliTurnEvents,
} from '@overture-os/contracts';

import type { AskServer } from '../command-channel';

import type { CliEnd, CliOutput, CliReply, CliTurnRun } from './adapter';

const POLL_MS = 5000;
const SEND_TIMEOUT_MS = 30_000;
/** Live text comes by a few letters; one request carries what has gathered in this time. */
const GATHER_MS = 100;
/** The server takes a body of 8 MB, and a long break gathers more than that. */
const BATCH_BYTES = 1024 * 1024;

/**
 * The turn is over for the server: a body it does not read (400) ends it, one that is too large (413) never gets
 * through, 410 — it is closed or unknown.
 */
const OVER = [400, 410, 413];

type Sent = 'accepted' | 'not_now' | 'over';

/** How the server let the turn go: `lost` — the feed was given up, or the turn is closed for the server. */
type FeedEnd = 'accepted' | 'lost';

/**
 * What a turn has to tell the server: numbered events until it accepts them, the open requests and the text being
 * written. Lives apart from the command channel: while no step is attached, everything waits here.
 */
export function openTurnFeed({
  turnId,
  conversationId,
  send,
  logger,
  onLost,
}: {
  turnId: string;
  conversationId: string;
  send: AskServer;
  logger: Logger;
  /** The server no longer has the turn. */
  onLost: () => void;
}) {
  let events: CliEvent[] = [];
  let lastNumber = 0;
  let live: { generationId: string; text: string; sent: number } | undefined;

  const requests = new Map<
    string,
    { request: CliRequest; reply: PromiseWithResolvers<CliReply> }
  >();

  const answered = new Set<string>();
  let ended = false;

  /** How many steps of the server are attached now. */
  let attached = 0;
  const givenUp = new AbortController();
  /** Something to send has appeared; heard only while a step is attached and takes it. */
  let changed = Promise.withResolvers<void>();
  /** Send the whole state now: a step has come or gone. */
  let poked = Promise.withResolvers<void>();

  function add(
    event: CliOutput | ({ kind: 'end'; messageIds: string[] } & CliEnd),
  ): void {
    lastNumber += 1;
    events.push({ ...event, number: lastNumber });
    changed.resolve();
  }

  function emit(event: CliOutput): void {
    if (ended) return;
    if (event.kind === 'answer' && live?.generationId === event.generationId) {
      live = undefined;
    }

    add(event);
  }

  function nextEvents(): CliEvent[] {
    let size = 0;

    const end = events.findIndex((event, index) => {
      size += Buffer.byteLength(JSON.stringify(event));
      return index > 0 && size > BATCH_BYTES;
    });

    return end === -1 ? [...events] : events.slice(0, end);
  }

  let lastFailure: string | undefined;

  /** Attempts repeat every few seconds; only a new reason is worth a record. */
  function noteFailure(failure: string): void {
    if (failure !== lastFailure) {
      logger.info('cli turn events not taken', { failure });
    }

    lastFailure = failure;
  }

  async function sendState(): Promise<Sent> {
    const poke = poked;
    const batch = nextEvents();
    const shown = batch.length === events.length ? live : undefined;
    const shownTo = shown?.text.length ?? 0;

    const body: CliTurnEvents = {
      conversationId,
      events: batch,
      requests: [...requests.values()].map(({ request }) => request),
      ...(shown && {
        live: {
          generationId: shown.generationId,
          offset: shown.sent,
          text: shown.text.slice(shown.sent),
        },
      }),
    };

    try {
      const response = await send(`/api/desktop/turns/${turnId}/events`, {
        method: 'POST',
        signal: AbortSignal.any([
          givenUp.signal,
          AbortSignal.timeout(SEND_TIMEOUT_MS),
        ]),
        ...requestBody(body),
      });

      if (!response.ok) {
        noteFailure(String(response.status));
        return OVER.includes(response.status) ? 'over' : 'not_now';
      }

      const { accepted } = CliTurnEventsResponseSchema.parse(
        await response.json(),
      );

      events = events.filter(({ number }) => number > accepted);
      // A step that came meanwhile has seen nothing of the text.
      if (shown && poke === poked) shown.sent = shownTo;

      lastFailure = undefined;

      if (batch.length > 0) {
        logger.info('cli turn events accepted', {
          accepted,
          kinds: batch.map(({ kind }) => kind),
          requests: requests.size,
        });
      }

      return 'accepted';
    } catch (error) {
      if (!givenUp.signal.aborted) noteFailure((error as Error).name);

      return 'not_now';
    }
  }

  /** Until a step comes or goes, or the time is out. */
  async function pause(): Promise<void> {
    const timer = new AbortController();

    await Promise.race([
      poked.promise,
      delay(POLL_MS, undefined, { signal: timer.signal }).catch(() => {}),
    ]);

    timer.abort();
  }

  async function deliver(): Promise<FeedEnd> {
    await poked.promise;

    while (!givenUp.signal.aborted) {
      poked = Promise.withResolvers();
      changed = Promise.withResolvers();
      const sent = await sendState();
      if (sent === 'accepted') {
        if (ended && events.length === 0) return 'accepted';
        if (attached === 0) {
          await pause();
        } else if (events.length === 0) {
          await Promise.race([poked.promise, changed.promise]);
          await delay(GATHER_MS);
        }
      } else if (sent === 'over') {
        onLost();
        return 'lost';
      } else {
        await pause();
      }
    }

    return 'lost';
  }

  const over = deliver();

  return {
    /** Settles when nothing is left to tell. */
    over,
    emit,
    /** A step takes the events from now on; the returned function detaches it. */
    attach(): () => void {
      attached += 1;
      if (live) live.sent = 0;

      poked.resolve();

      return () => {
        attached -= 1;
        poked.resolve();
      };
    },
    /** Asks the server about the turn at once. */
    poke: () => poked.resolve(),
    write: (generationId: string, delta: string): void => {
      if (ended) return;
      if (live?.generationId !== generationId) {
        live = { generationId, text: '', sent: 0 };
      }

      live.text += delta;
      changed.resolve();
    },
    ask: (async (asked, withdrawn) => {
      withdrawn.throwIfAborted();
      if (ended) throw new Error('The turn has ended');

      const requestId = randomUUID();
      const reply = Promise.withResolvers<CliReply>();
      requests.set(requestId, { request: { ...asked, requestId }, reply });
      logger.info('cli request opened', { requestId, kind: asked.kind });
      changed.resolve();

      const withdraw = () => {
        if (!requests.delete(requestId)) return;

        logger.info('cli request withdrawn', { requestId });
        reply.reject(new Error('The program no longer waits'));
        changed.resolve();
      };

      withdrawn.addEventListener('abort', withdraw);

      try {
        return await reply.promise;
      } finally {
        withdrawn.removeEventListener('abort', withdraw);
      }
    }) satisfies CliTurnRun['ask'],
    /** The program gets the first answer to a request alone. */
    answer: (requestId: string, answer: CliReply): 'accepted' | 'gone' => {
      if (answered.has(requestId)) return 'accepted';

      const waiting = requests.get(requestId);
      if (!waiting) return 'gone';

      answered.add(requestId);
      requests.delete(requestId);
      waiting.reply.resolve(answer);
      return 'accepted';
    },
    /** The last event, with the messages the program got: nothing is written or asked after it. */
    end(end: CliEnd, messageIds: string[]): void {
      ended = true;
      live = undefined;

      for (const { reply } of requests.values()) {
        reply.reject(new Error('The turn has ended'));
      }

      requests.clear();
      add({ kind: 'end', ...end, messageIds });
    },
    /** Nobody is told of the turn any more. */
    giveUp(): void {
      givenUp.abort();
      poked.resolve();
    },
  };
}
