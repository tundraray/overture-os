import type { HistoryEntry, RequestStart } from '../session/history-entries';

import { loadState } from './agent-state';
import type { BaseAgent } from './base-agent';

const AT = new Date(0);

function task(seq: number): HistoryEntry {
  return {
    seq,
    kind: 'task',
    createdAt: AT,
    content: {
      text: 'go',
      tools: [],
      schedule: null,
      sentAt: null,
      files: [],
      mentions: [],
      context: null,
    },
  };
}

function platformMessage(seq: number): HistoryEntry {
  return {
    seq,
    kind: 'platform_message',
    createdAt: AT,
    content: {
      sections: [{ key: 'tasks', text: 'a list', gone: false }],
      timeZone: null,
    },
  };
}

function compaction(seq: number, throughSeq: number): HistoryEntry {
  return {
    seq,
    kind: 'compaction',
    createdAt: AT,
    content: { summary: 'a summary', throughSeq, tailPreviewChars: null },
  };
}

const seqsOf = (entries: readonly HistoryEntry[]): number[] =>
  entries.map(({ seq }) => seq);

// Red if a branch or a subagent reads another's state, or the next entry gets the number of one left out.
describe('an agent reads its history without the platform messages its start is newer than', () => {
  const START: RequestStart = {
    tools: [],
    prompt: 'You help.',
    sections: [],
    timeZone: 'UTC',
    seq: 2,
  };
  it.each<
    [
      string,
      {
        readonly own: readonly HistoryEntry[];
        readonly parent: readonly HistoryEntry[] | null;
        readonly start: RequestStart | null;
      },
      {
        readonly own: number[];
        readonly prefix: number[] | null;
        readonly lastSeq: number;
      },
    ]
  >([
    [
      'the tail of a compaction with no start after it, the last entry left out but counted',
      {
        own: [
          task(4),
          platformMessage(5),
          compaction(6, 3),
          platformMessage(7),
        ],
        parent: null,
        start: null,
      },
      { own: [4, 6], prefix: null, lastSeq: 7 },
    ],
    [
      'a stored start: the messages after it stay',
      {
        own: [task(1), platformMessage(2), platformMessage(3)],
        parent: null,
        start: START,
      },
      { own: [1, 3], prefix: null, lastSeq: 3 },
    ],
    [
      "a subagent that goes on from its parent's history: none of the parent's, whatever its own start",
      {
        own: [task(1), platformMessage(3)],
        parent: [task(1), platformMessage(2), platformMessage(4)],
        start: START,
      },
      { own: [1, 3], prefix: [1], lastSeq: 3 },
    ],
  ])('%s', async (_, { own, parent, start }, expected) => {
    const agent = {
      sessions: {
        get: async () => ({
          parentId: parent === null ? null : 'parent-1',
          forkedThroughSeq: parent === null ? null : 4,
        }),
      },
      history: { visible: async () => own, through: async () => parent },
      conversationRows: { requestStart: async () => start },
    } as unknown as BaseAgent;

    const state = await loadState(agent, 'agent-1');

    expect({
      own: seqsOf(state.entries),
      prefix:
        state.forkPrefix === undefined
          ? null
          : seqsOf(state.forkPrefix.entries),
      lastSeq: state.lastSeq,
    }).toEqual(expected);
  });
});
