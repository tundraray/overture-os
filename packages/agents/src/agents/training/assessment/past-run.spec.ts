import type { Task } from '@overture-os/runtime';

import type {
  HistoryContent,
  HistoryEntry,
} from '../../../session/history-entries';

import { profiledCalls, runsOf } from './past-run';

// Catches: the trainer or the nightly review reading the question or the found lines of a past memory search —
// also of a call whose arguments the model extended with `scope: 'agent'`, which the rule of the other memory tools
// would show whole.

const RUN = 'run-1';
const AT = new Date('2026-11-20T10:00:00.000Z');
const QUESTION = 'what does Anya prefer';
const FOUND = 'user: Anya reads last week only';

const CALLS = [
  { callId: 'c1', tool: 'search_memory', args: { query: QUESTION } },
  {
    callId: 'c2',
    tool: 'search_memory',
    args: { query: QUESTION, scope: 'agent' },
  },
  { callId: 'c3', tool: 'read_file', args: { path: 'notes.md' } },
];

function entry<K extends HistoryEntry['kind']>(
  seq: number,
  kind: K,
  content: HistoryContent<K>,
): HistoryEntry {
  // The kind and its content are given together; TypeScript cannot correlate them across the union.
  return { seq, kind, createdAt: AT, content } as HistoryEntry;
}

const ENTRIES: HistoryEntry[] = [
  entry(1, 'model_answer', {
    text: 'looking',
    toolCalls: CALLS.map((call) => ({ ...call, server: null })),
    generationId: 'generation-1',
    firstTokenAt: null,
  }),
  ...CALLS.map((call, index) =>
    entry(index + 2, 'tool_result', {
      ...call,
      server: null,
      outcome: 'success',
      refusalReason: null,
      refusalDetail: null,
      text: FOUND,
      startedAt: AT.toISOString(),
      finishedAt: AT.toISOString(),
      sources: [],
      file: null,
    }),
  ),
];

const history = {
  all: async () => ENTRIES,
  taskText: async () => '',
};

const tree = [{ taskId: RUN, parentId: null }] as Task[];

it('a past memory search is read without its question and its found lines', async () => {
  const [run] = await runsOf(
    {
      history,
      tasks: {
        listTree: async () => tree,
        get: async () => {
          throw new Error('the read of the calls gets no task');
        },
      },
      conversationRows: {
        findMany: async () => [],
        find: async () => undefined,
      },
    },
    RUN,
    RUN,
    'owner-1',
  );

  expect(
    run?.calls.map(({ callId, args, text, outcome }) => ({
      callId,
      args,
      text,
      outcome,
    })),
  ).toEqual([
    { callId: 'c1', args: {}, text: null, outcome: 'success' },
    { callId: 'c2', args: {}, text: null, outcome: 'success' },
    {
      callId: 'c3',
      args: { path: 'notes.md' },
      text: FOUND,
      outcome: 'success',
    },
  ]);

  const profiled = await profiledCalls(history, { conversation: RUN, tree });
  expect(profiled.map((call) => call.callId)).toEqual(['c3']);
});
