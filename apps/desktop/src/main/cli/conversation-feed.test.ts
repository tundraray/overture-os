import { setTimeout as delay } from 'node:timers/promises';
import fc from 'fast-check';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { silentLogger } from '@overture-os/common/testing';
import type { CliChange, HistoryEntry } from '@overture-os/contracts';

import type { FeedEvent } from './adapter';
import { openConversationFeed } from './conversation-feed';
import { openReceiver } from './testing';

// The feed waits by the timers of the test.
vi.mock('node:timers/promises', () => ({
  setTimeout: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
}));

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout'] }));
afterEach(() => void vi.useRealTimers());

const CONVERSATION = '00000000-0000-4000-8000-0000000000c1';
const RUN = '00000000-0000-4000-8000-0000000000a1';
/** Longer than the feed waits between two attempts. */
const LONG_MS = 6000;
/** Longer than the feed gathers events for one request. */
const SLOW_MS = 1000;

type Kind =
  | 'answer'
  | 'call'
  | 'result'
  | 'request'
  | 'decision'
  | 'message'
  | 'words'
  | 'end';

type Step =
  | { do: 'happen'; kind: Kind }
  /** Words the server closes before they come. */
  | { do: 'happen late' }
  /** What becomes of every request from now on. */
  | {
      do: 'answer';
      how: 'well' | 'slowly' | 'request lost' | 'answer lost' | 'failure';
    }
  | { do: 'write on the server' }
  | { do: 'stop on the server' }
  | { do: 'reconnect' }
  | { do: 'wait'; ms: number };

const steps: fc.Arbitrary<Step[]> = fc.array(
  fc.oneof(
    {
      weight: 4,
      arbitrary: fc.record({
        do: fc.constant('happen' as const),
        kind: fc.constantFrom<Kind>(
          'answer',
          'call',
          'result',
          'request',
          'decision',
          'message',
          'words',
          'end',
        ),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        do: fc.constant('answer' as const),
        how: fc.constantFrom(
          'well',
          'slowly',
          'request lost',
          'answer lost',
          'failure',
        ),
      }),
    },
    {
      weight: 3,
      arbitrary: fc.record({
        do: fc.constant('wait' as const),
        ms: fc.constantFrom(0, 50, LONG_MS),
      }),
    },
    fc.constantFrom<Step>(
      { do: 'happen late' },
      { do: 'write on the server' },
      { do: 'stop on the server' },
      { do: 'reconnect' },
    ),
  ),
  { maxLength: 40 },
);

const uuidOf = (id: number) =>
  `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`;

/** The `id`-th event; what is about a call or a request is about the last one. */
function eventOf(
  kind: Kind,
  id: number,
  last: { call: string; request: string },
) {
  const generationId = `g-${id}`;
  const name = `e-${id}`;

  const events: Record<Kind, () => FeedEvent> = {
    answer: () => ({ kind: 'answer', generationId, text: name, calls: [] }),
    call: () => {
      last.call = uuidOf(id);
      return {
        kind: 'answer',
        generationId,
        text: name,
        calls: [
          {
            callId: last.call,
            name: 'cli_command',
            args: { command: 'build' },
          },
        ],
      };
    },
    result: () => ({
      kind: 'result',
      callId: last.call,
      outcome: 'success',
      text: name,
      cut: false,
    }),
    request: () => {
      last.request = uuidOf(id);
      return {
        kind: 'request',
        request: {
          requestId: last.request,
          callId: last.call,
          kind: 'permission',
          subject: 'command',
          target: 'build',
          session: false,
        },
      };
    },
    decision: () => ({
      kind: 'decision',
      requestId: last.request,
      answer: { kind: 'allow' },
    }),
    message: () => ({ kind: 'message', text: name, files: [] }),
    words: () => ({ kind: 'message', messageId: name }),
    end: () => ({ kind: 'end', outcome: 'completed' }),
  };

  return events[kind]();
}

/** The texts that came from the computer, in the order of the entries. */
const textsOf = (
  entries: readonly (
    Pick<HistoryEntry, 'kind' | 'content'> | { kind: string; content: object }
  )[],
) =>
  entries.flatMap(({ kind, content }) =>
    ['model_answer', 'user_message'].includes(kind) && 'text' in content
      ? [content.text]
      : [],
  );

// Catches: an event lost, written twice or out of its place, a row of the window under a number of another one, a stop
// the server never hears the end of - whatever answers were lost, repeated or refused.
it('tells the server and the window everything once and in order', async () => {
  await fc.assert(
    fc.asyncProperty(steps, async (script) => {
      const receiver = openReceiver(CONVERSATION);
      let how: Extract<Step, { do: 'answer' }>['how'] = 'well';
      let window: HistoryEntry[] = [];
      let over: string | undefined;
      let stopsMade = 0;
      let stopsHeard = 0;

      const feed = openConversationFeed({
        conversationId: CONVERSATION,
        runId: RUN,
        seq: 1,
        isWorking: () => true,
        logger: silentLogger,
        send: async (_path, { body }) => {
          if (how === 'request lost') throw new Error('No connection');
          if (how === 'failure') return new Response(null, { status: 502 });

          const answer = receiver.take(body as string);
          if (how === 'answer lost') throw new Error('No answer');
          if (how === 'slowly') await delay(SLOW_MS);

          return answer;
        },
        tell: (change: CliChange) => {
          if (change.kind !== 'entries') return;

          window = [
            ...window.filter(({ seq }) => seq < change.from),
            ...change.entries,
          ];
        },
        onAnswer: ({ stop }) => {
          if (!stop) return;

          stopsHeard += 1;
          feed.confirmStop();
        },
        onOver: (reason) => (over = reason),
      });

      const told: FeedEvent[] = [];
      const last = { call: RUN, request: RUN };
      let id = 0;

      const happen = (kind: Kind) => {
        const event = eventOf(kind, ++id, last);
        feed.add(event);
        told.push(event);
      };

      for (const step of script) {
        switch (step.do) {
          case 'happen':
            happen(step.kind);
            break;
          case 'happen late': {
            const messageId = `late-${++id}`;
            receiver.close(messageId);
            feed.add({ kind: 'message', messageId });
            break;
          }
          case 'answer':
            ({ how } = step);
            break;
          case 'write on the server':
            receiver.history.push('of the server');
            break;
          case 'stop on the server':
            if (!receiver.stopped) stopsMade += 1;

            receiver.stopped = true;
            break;
          case 'reconnect':
            feed.connect();
            break;
          case 'wait':
            await vi.advanceTimersByTimeAsync(step.ms);
        }
      }

      how = 'well';
      await vi.advanceTimersByTimeAsync(2 * LONG_MS);
      const isSettled = () => feed.isSent() && !receiver.stopped;

      for (let round = 0; round < 50 && !isSettled(); round++) {
        await vi.advanceTimersByTimeAsync(LONG_MS);
      }

      // The server has written an entry of its own, and the last event happens while an answer is on its way.
      receiver.history.push('of the server');
      how = 'slowly';
      happen('message');
      await vi.advanceTimersByTimeAsync(SLOW_MS / 2);
      happen('answer');
      how = 'request lost';
      await vi.advanceTimersByTimeAsync(LONG_MS);
      // What the server has not got yet stands in the window right after its history.
      const unsent = window.filter(({ seq }) => seq > receiver.history.length);
      feed.dispose();

      expect({ over, stopped: receiver.stopped }).toEqual({
        over: undefined,
        stopped: false,
      });

      expect(
        receiver.events.map(({ number: _number, at: _at, ...event }) => event),
      ).toEqual(told.slice(0, -1));

      const stored = receiver.history.filter(
        (entry) => entry !== 'of the server',
      );

      expect([...textsOf(stored), ...textsOf(unsent)]).toEqual(
        told.flatMap((event) =>
          'text' in event && event.kind !== 'result' ? [event.text] : [],
        ),
      );

      expect(unsent).toMatchObject([{ seq: receiver.history.length + 1 }]);
      // A stop heard again would end the turn after the stopped one.
      expect(stopsHeard).toBeLessThanOrEqual(stopsMade);
    }),
    {
      // The word that a stop is carried out goes with a message the server refuses.
      examples: [
        [
          [
            { do: 'stop on the server' },
            { do: 'answer', how: 'slowly' },
            { do: 'happen', kind: 'answer' },
            { do: 'wait', ms: 50 },
            { do: 'happen late' },
            { do: 'happen', kind: 'end' },
          ],
        ],
      ],
    },
  );
});
