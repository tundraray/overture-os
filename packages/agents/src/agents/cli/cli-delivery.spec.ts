import { silentLogger } from '@overture-os/common/testing';
import type { CliEvent } from '@overture-os/contracts';
import type { StepContext, StepMessage } from '@overture-os/runtime';

import type { HistoryEntry, NewHistoryEntry } from '../../session';

import type { LedConversation } from './cli-conversation';
import { CliDelivery } from './cli-delivery';
import { foldEvents } from './cli-events';
import { turnChange } from './turn-change';

/** The last entry before the turn whose end the step is told. */
const TURN_AFTER_SEQ = 2;

const answer = (
  seq: number,
  text: string,
  parentCallId?: string,
): HistoryEntry => ({
  seq,
  kind: 'model_answer',
  createdAt: new Date(),
  content: {
    generationId: `g-${seq}`,
    text,
    toolCalls: [],
    firstTokenAt: null,
    ...(parentCallId !== undefined && { parentCallId }),
  },
});

/** The step of an assignment whose last turn is over, with one message, over its history; its computer is away. */
function stepOver(
  entries: HistoryEntry[],
  message: Pick<StepMessage, 'kind' | 'payload'>,
  closed = false,
) {
  const delivery = new CliDelivery(
    { deliver: async () => ({ status: 'desktop_offline' }) },
    {
      after: async (_taskId: string, seq: number) =>
        entries.filter((entry) => entry.seq > seq),
      append: async (_taskId: string, added: NewHistoryEntry[]) => {
        for (const entry of added) {
          const seq = (entries.at(-1)?.seq ?? 0) + 1;
          entries.push({ ...entry, seq } as HistoryEntry);
        }
      },
    } as unknown as ConstructorParameters<typeof CliDelivery>[1],
    { lastSeq: async () => entries.length },
    {
      find: async () => ({
        closed,
        model: 'codex',
        cli: { turn: null, lastTurnAfterSeq: TURN_AFTER_SEQ },
      }),
      update: async () => undefined,
    } as unknown as ConstructorParameters<typeof CliDelivery>[3],
    {
      markDelivered: async (_taskId: string, ids: string[]) =>
        ids.map((messageId) => ({ messageId })),
    } as unknown as ConstructorParameters<typeof CliDelivery>[4],
    { notify: async () => undefined },
    { failed: async () => undefined },
    {
      read: async () => ({
        key: 'tool_result_settings',
        value: {
          storeFromChars: 50_000,
          previewChars: 2000,
          readMaxTokens: 25_000,
        },
        updatedAt: null,
      }),
    } as unknown as ConstructorParameters<typeof CliDelivery>[7],
    silentLogger,
  );

  return delivery.step({
    taskId: 'cli-1',
    rootId: 'chat-1',
    parentId: 'chat-1',
    ownerId: 'anna',
    messages: [{ messageId: 'm-1', createdAt: new Date(), ...message }],
    signal: new AbortController().signal,
    yieldSlot: () => undefined,
    guard: async (work: () => Promise<unknown>) => ({
      outcome: 'committed',
      value: await work(),
    }),
  } as unknown as StepContext);
}

// Catches: the agent above gets the words of a sub-agent of the CLI or of an earlier turn as the report.
it.each([
  {
    name: 'the last text of the CLI itself',
    entries: [
      answer(2, 'Old'),
      answer(3, 'Looking'),
      answer(4, 'Fixed'),
      answer(5, 'Looked around', 'call-1'),
      answer(6, ''),
    ],
    report: 'Fixed',
  },
  {
    name: 'nothing when the CLI itself said nothing in its turn',
    entries: [answer(2, 'Old'), answer(3, 'Looked around', 'call-1')],
    report: '',
  },
])('a finished assignment reports $name', async ({ entries, report }) => {
  expect(await stepOver(entries, turnChange({ outcome: 'completed' }))).toEqual(
    {
      outcome: 'complete',
      result: { report, document: null },
    },
  );
});

// Catches: a finished assignment that works for ever after words its computer did not get, or reports to the agent above
// a second time; an assignment whose turn the user cut off ended by such words.
it.each([
  {
    name: 'a finished assignment ends again without a report',
    closed: true,
    result: { outcome: 'fail', reason: 'desktop_offline', quiet: true },
  },
  {
    name: 'an unfinished one goes on',
    closed: false,
    result: { outcome: 'wait' },
  },
])("the user's words to an absent computer: $name", async (row) => {
  const words = {
    kind: 'user_message',
    payload: {
      text: 'And the lint',
      mentions: [],
      tools: [],
      files: [],
      context: null,
      installationId: null,
    },
  };

  expect(await stepOver([answer(3, 'Fixed')], words, row.closed)).toMatchObject(
    row.result,
  );
});

// Catches: the user is not called to the answer of a turn when a compaction ends right after it.
it('the end of a compaction does not take the place of the end of a turn', () => {
  const at = '2027-01-01T10:00:00.000Z';
  const started = { kind: 'start', model: null, effort: null, at } as const;
  const completed = { kind: 'end', outcome: 'completed', at } as const;

  const events: CliEvent[] = [
    { ...started, number: 1, compact: false },
    { ...completed, number: 2 },
    { ...started, number: 3, compact: true },
    { ...completed, number: 4 },
  ];

  const conversation = {
    task: { taskId: 'cli-1', status: 'waiting' },
    cli: { model: null, effort: null, turn: null, lastTurnAfterSeq: null },
  } as unknown as LedConversation;

  expect(foldEvents(events, conversation, 1, new Map()).end).toBe(events[1]);
});
