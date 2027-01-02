import { setTimeout as delay } from 'node:timers/promises';

import { requestBody } from '@overture-os/client';
import type { Logger } from '@overture-os/common';
import {
  cliEntries,
  CliEventsResponseSchema,
  type CliChange,
  type CliEntry,
  type CliEvent,
  type CliEvents,
  type CliSnapshot,
  type HistoryEntry,
  type OpenCliCalls,
} from '@overture-os/contracts';

import type { AskServer } from '../command-channel';

import type { FeedEvent, Without } from './adapter';
import { shown, shownValue } from './event-text';

const POLL_MS = 5000;
const SEND_TIMEOUT_MS = 30_000;
/** Live text comes by a few letters; one request carries what has gathered in this time. */
const GATHER_MS = 100;
/** The server takes a body of 8 MB, and a long break gathers more than that. */
const BATCH_BYTES = 1024 * 1024;

/** The conversation is deleted or is not this computer's. */
const CLOSED = 410;
/** The server does not read the batch, or it is too large: it would never get through. */
const BROKEN = [400, 413];

/** An event the server has not accepted, with the entries it writes. */
type Item = {
  event: Without<CliEvent, 'number'>;
  entries: readonly CliEntry[];
};

/** What an accepted batch has told of the words of the server and of a stop. */
export type FeedAnswer = {
  /** The ids of the words the server has accepted. */
  accepted: string[];
  /** The words the server has already closed with an error. */
  refused?: string;
  /** The turn was stopped on the server. */
  stop: boolean;
};

/** The window itself takes a call for an ended one once it has the result. */
const unanswered = <Call extends object>(call: Call) => ({
  ...call,
  state: 'sending' as const,
});

/** An entry as the window shows it; one the server alone can show, or nobody is shown, only takes its seq. */
function shownEntry(entry: CliEntry, seq: number): HistoryEntry[] {
  switch (entry.kind) {
    case 'server_message':
    case 'tool_decision':
      return [];
    case 'model_answer': {
      const toolCalls = entry.content.toolCalls.map(unanswered);
      return [{ ...entry, seq, content: { ...entry.content, toolCalls } }];
    }
    case 'action_call':
      return [
        { ...entry, seq, content: { call: unanswered(entry.content.call) } },
      ];
    default:
      return [{ ...entry, seq }];
  }
}

const entriesOf = (items: readonly Item[]) =>
  items.flatMap(({ entries }) => entries);

/** The items as the history will hold them after the entry `seq`. */
const shownAfter = (seq: number, items: readonly Item[]): HistoryEntry[] =>
  entriesOf(items).flatMap((entry, index) =>
    shownEntry(entry, seq + index + 1),
  );

/** Wakes whoever waits for it at the moment. */
function openBell() {
  let next = Promise.withResolvers<void>();

  return {
    ring(): void {
      next.resolve();
      next = Promise.withResolvers();
    },
    heard: () => next.promise,
    /** Until the bell or the end of the time. */
    heardWithin: (ms: number) =>
      Promise.race([next.promise, delay(ms, undefined, { ref: false })]),
  };
}

/**
 * The events of a conversation through all its turns, kept until the server accepts them, and the text being written.
 * The server gets them in order and each once; the window gets them as the entries the history will hold.
 */
export function openConversationFeed({
  conversationId,
  runId,
  seq,
  send,
  isWorking,
  tell,
  onAnswer,
  onOver,
  logger,
}: {
  conversationId: string;
  runId: string;
  /** The last entry of the history. */
  seq: number;
  send: AskServer;
  /** A turn runs: the server is asked about a stop even with nothing to tell it. */
  isWorking: () => boolean;
  tell: (change: CliChange) => void;
  onAnswer: (answer: FeedAnswer) => void;
  /** Nothing more is sent: the server no longer has the conversation, or could not read it. */
  onOver: (reason: 'closed' | 'broken') => void;
  logger: Logger;
}) {
  let items: Item[] = [];
  /** The number of the last accepted event; the items count on from it. */
  let accepted = 0;
  let lastSeq = seq;
  /** The calls without a result after every item. */
  let openCalls: OpenCliCalls = new Map();
  let live: { generationId: string; text: string; sent: number } | undefined;
  /** How many items stand before the word that a stop of the server is carried out. */
  let beforeStopDone: number | undefined;

  const disposed = new AbortController();
  const news = openBell();
  const connected = openBell();
  const answered = openBell();

  function add(event: FeedEvent): void {
    if (
      event.kind === 'end' ||
      (event.kind === 'answer' && event.generationId === live?.generationId)
    ) {
      live = undefined;
    }

    // The server refuses a whole batch for one text it does not take.
    const timed = { ...shownValue(event), at: new Date().toISOString() };

    const written = cliEntries(
      [{ ...timed, number: accepted + items.length + 1 }],
      openCalls,
      conversationId,
    );

    const before = lastSeq + entriesOf(items).length;
    const item = { event: timed, entries: written.entries };
    items.push(item);
    openCalls = written.openCalls;
    const entries = shownAfter(before, [item]);
    if (entries.length > 0) {
      tell({ kind: 'entries', conversationId, from: before + 1, entries });
    }

    news.ring();
  }

  function nextBatch(): Item[] {
    const ready = items.slice(0, beforeStopDone);
    let size = 0;

    const end = ready.findIndex(({ event }, index) => {
      size += Buffer.byteLength(JSON.stringify(event));
      return index > 0 && size > BATCH_BYTES;
    });

    return end === -1 ? ready : ready.slice(0, end);
  }

  /**
   * Moves the accepted items into the history and drops the refused one, which stands right after them. Tells the window
   * when the history holds them by other numbers.
   */
  function settle(taken: Item[], serverSeq: number, isRefused: boolean): void {
    const from = lastSeq + 1;
    const count = entriesOf(taken).length;
    const hasMoved = serverSeq !== lastSeq + count;
    const settled = taken.length + (isRefused ? 1 : 0);
    items = items.slice(settled);
    accepted += taken.length;
    lastSeq = serverSeq;
    if (beforeStopDone !== undefined) beforeStopDone -= settled;
    if (!hasMoved && !isRefused) return;

    tell({
      kind: 'entries',
      conversationId,
      from,
      entries: shownAfter(serverSeq - count, [...taken, ...items]).filter(
        (entry) => entry.seq >= from,
      ),
    });
  }

  let lastFailure: string | undefined;

  /** Attempts repeat every few seconds; only a new reason is worth a record. */
  function noteFailure(failure: string): void {
    if (failure !== lastFailure) {
      logger.info('cli events not taken', { failure });
    }

    lastFailure = failure;
  }

  function over(reason: 'closed' | 'broken', status: number): void {
    logger[reason === 'broken' ? 'error' : 'info']('cli feed over', {
      status,
      accepted,
      left: items.length,
    });

    dispose();
    onOver(reason);
  }

  /** Whether the server has answered the batch. */
  async function sendBatch(): Promise<boolean> {
    const batch = nextBatch();
    const isStopDone = batch.length === beforeStopDone;
    const text = batch.length === items.length ? live : undefined;
    const from = text?.sent ?? 0;
    const to = text?.text.length ?? 0;

    const body: CliEvents = {
      runId,
      events: batch.map(({ event }, index) => ({
        ...event,
        number: accepted + index + 1,
      })),
      ...(text &&
        to > from && {
          live: {
            generationId: text.generationId,
            offset: from,
            text: text.text.slice(from),
          },
        }),
      ...(isStopDone && { stopDone: true }),
    };

    try {
      const response = await send(
        `/api/desktop/conversations/${conversationId}/events`,
        {
          method: 'POST',
          signal: AbortSignal.any([
            disposed.signal,
            AbortSignal.timeout(SEND_TIMEOUT_MS),
          ]),
          ...requestBody(body),
        },
      );

      disposed.signal.throwIfAborted();
      const { status } = response;
      if (status === CLOSED || BROKEN.includes(status)) {
        over(status === CLOSED ? 'closed' : 'broken', status);
        return false;
      }
      if (!response.ok) {
        noteFailure(String(status));
        return false;
      }

      const answer = CliEventsResponseSchema.parse(await response.json());
      disposed.signal.throwIfAborted();
      const taken = items.slice(0, Math.max(0, answer.accepted - accepted));
      // A stop that comes until the server hears it is done is the same one.
      const stop = answer.stop === true && beforeStopDone === undefined;
      const isRefused = answer.refused !== undefined;
      settle(taken, answer.lastSeq, isRefused);
      // The server hears that the stop is done only with a batch it takes whole.
      if (isStopDone && !isRefused) beforeStopDone = undefined;
      // A channel opened meanwhile has asked for the whole text again.
      if (text?.sent === from) text.sent = to;

      lastFailure = undefined;

      if (batch.length > 0) {
        logger.info('cli events accepted', {
          accepted,
          lastSeq,
          kinds: taken.map(({ event }) => event.kind),
          refused: answer.refused,
        });
      }

      onAnswer({
        accepted: taken.flatMap(({ event }) =>
          'messageId' in event ? [event.messageId] : [],
        ),
        refused: answer.refused,
        stop,
      });

      return true;
    } catch (error) {
      if (!disposed.signal.aborted) noteFailure((error as Error).name);

      return false;
    }
  }

  const hasNews = (): boolean =>
    items.length > 0 ||
    beforeStopDone !== undefined ||
    (live !== undefined && live.sent < live.text.length);

  async function deliver(): Promise<void> {
    while (!disposed.signal.aborted) {
      if (!hasNews() && !isWorking()) {
        await news.heard();
        continue;
      }
      if (!hasNews()) await news.heardWithin(POLL_MS);
      if (disposed.signal.aborted) return;

      if (await sendBatch()) {
        answered.ring();
        await delay(GATHER_MS);
      } else {
        await connected.heardWithin(POLL_MS);
      }
    }
  }

  function dispose(): void {
    disposed.abort();
    for (const bell of [news, connected, answered]) bell.ring();
  }

  void deliver();

  return {
    add,
    write(generationId: string, delta: string): void {
      if (live?.generationId !== generationId) {
        live = { generationId, text: '', sent: 0 };
      }

      const offset = live.text.length;
      const text = shown(delta);
      live.text += text;
      tell({ kind: 'text', conversationId, generationId, offset, text });
      news.ring();
    },
    /** The server hears this app again and may have lost the text. */
    connect(): void {
      if (live) live.sent = 0;

      news.ring();
      connected.ring();
    },
    /** The seq of the last entry as somebody has just read it; the server's own answers know better. */
    learnSeq(read: number): void {
      if (items.length === 0) lastSeq = Math.max(lastSeq, read);
    },
    /** After everything told so far the server hears that its stop is carried out. */
    confirmStop(): void {
      beforeStopDone = items.length;
      news.ring();
    },
    isSent: () => items.length === 0,
    snapshot: (): Omit<CliSnapshot, 'state'> => ({
      from: lastSeq + 1,
      entries: shownAfter(lastSeq, items),
      live: live ? { generationId: live.generationId, text: live.text } : null,
    }),
    /** Settles when the server has everything, or nothing more is sent. */
    async delivered(): Promise<void> {
      connected.ring();
      while (!disposed.signal.aborted && hasNews()) await answered.heard();
    },
    dispose,
  };
}
