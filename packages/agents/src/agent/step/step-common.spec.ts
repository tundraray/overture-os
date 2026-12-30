import { describe, expect, it } from 'vitest';

import type { HistoryEntry } from '../../session/history-entries';

import { providerMessagesOf } from './step-common';

const AT = new Date('2026-12-23T10:00:00.000Z');

const sentAtTen = (seq: number, text: string): HistoryEntry => ({
  seq,
  kind: 'user_message',
  createdAt: AT,
  content: {
    text,
    tools: [],
    schedule: null,
    sentAt: AT.toISOString(),
    files: [],
    mentions: [],
    context: null,
    installationId: null,
  },
});
const platformMessage = (
  seq: number,
  timeZone: string | null,
): HistoryEntry => ({
  seq,
  kind: 'platform_message',
  createdAt: AT,
  content: {
    sections: [
      { key: timeZone === null ? 'tasks' : 'turn', text: 'new', gone: false },
    ],
    timeZone,
  },
});

/** The messages that carry a send time, as the model reads them. */
const sentLines = (
  read: readonly HistoryEntry[],
  shown: readonly HistoryEntry[],
): string[] =>
  providerMessagesOf({ entries: read, lastSeq: read.length }, shown, {
    timeZone: 'UTC',
    startSeq: 0,
    startTools: [],
    reportPathOf: () => null,
  }).flatMap((message) =>
    message.role === 'user' &&
    typeof message.content === 'string' &&
    message.content.startsWith('[Sent ')
      ? [message.content]
      : [],
  );

// A line the provider already has in its cache must not change when the user moves to another zone.
describe('a send time is shown in the zone in force at its place in the history', () => {
  it.each<[string, HistoryEntry[], HistoryEntry[], string[]]>([
    [
      'the zone changes from the platform message on',
      [sentAtTen(1, 'before'), platformMessage(2, 'Asia/Tokyo')],
      [sentAtTen(3, 'after')],
      ['[Sent 2026-12-23 10:00]\nbefore', '[Sent 2026-12-23 19:00]\nafter'],
    ],
    [
      'a platform message without a zone changes nothing',
      [
        platformMessage(1, 'Asia/Tokyo'),
        sentAtTen(2, 'before'),
        platformMessage(3, null),
      ],
      [sentAtTen(4, 'after')],
      ['[Sent 2026-12-23 19:00]\nbefore', '[Sent 2026-12-23 19:00]\nafter'],
    ],
  ])('%s', (_, read, shown, expected) => {
    expect(sentLines(read, shown)).toEqual(expected);
  });
});
