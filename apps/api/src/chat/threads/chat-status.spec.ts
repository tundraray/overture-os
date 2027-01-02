import type {
  AgentStatus,
  ChatStatus,
  ConversationState,
  TaskStatus,
  WaitReason,
} from '@overture-os/contracts';

import {
  chatStatus,
  conversationState,
  conversationStateAt,
  isCompactable,
} from './chat-status';

type Row = {
  name: string;
  root: { status: AgentStatus; failureReason: string | null };
  task: { status: TaskStatus; waitReason: WaitReason | null };
  cliTurnRuns: boolean;
  expected: { status: ChatStatus; failureReason: string | null };
};

describe('chat status', () => {
  it.each<Row>([
    {
      name: 'root interrupted',
      root: { status: 'interrupted', failureReason: null },
      task: { status: 'waiting', waitReason: 'messages' },
      cliTurnRuns: false,
      expected: { status: 'interrupted', failureReason: null },
    },
    {
      name: 'root waits for its children with an open question',
      root: { status: 'awaiting_confirmation', failureReason: null },
      task: { status: 'waiting', waitReason: 'children' },
      cliTurnRuns: false,
      expected: { status: 'awaiting_confirmation', failureReason: null },
    },
    {
      name: 'root failed on the turn limit',
      root: { status: 'failed', failureReason: 'turn_limit' },
      task: { status: 'failed', waitReason: null },
      cliTurnRuns: false,
      expected: { status: 'failed', failureReason: 'turn_limit' },
    },
    {
      name: 'the task waits for messages while the computer works on a turn',
      root: { status: 'working', failureReason: null },
      task: { status: 'waiting', waitReason: 'messages' },
      cliTurnRuns: true,
      expected: { status: 'working', failureReason: null },
    },
  ])(
    "chat status follows the root's task and view: $name",
    ({ root, task, cliTurnRuns, expected }) => {
      expect(chatStatus({ root, task, cliTurnRuns })).toEqual(expected);
    },
  );
});

type StateRow = {
  name: string;
  facts: Partial<Parameters<typeof conversationState>[0]>;
  state: ConversationState | null;
  time: Date | null;
};

const QUESTION_AT = new Date('2026-12-01T09:00:00.000Z');
const ANSWER_AT = new Date('2026-12-02T10:00:00.000Z');
const FAILURE_AT = new Date('2026-12-03T11:00:00.000Z');

const IDLE_READ = {
  rootAnswering: false,
  agentsWorking: false,
  lastAnswerSeq: null,
  lastFailureSeq: null,
  seenThroughSeq: 0,
  questionOpenedAt: null,
  lastAnswerAt: ANSWER_AT,
  lastFailureAt: FAILURE_AT,
};

// A question beats work, work beats the last entry after the seen mark, and a read failure or answer gives no state.
// The time is that of the event that gave the state, never another event's.
describe('conversation state and its time', () => {
  it.each<StateRow>([
    {
      name: "a subagent's card while the root works waits for you, though an answer is unread",
      facts: {
        questionOpenedAt: QUESTION_AT,
        rootAnswering: true,
        agentsWorking: true,
        lastAnswerSeq: 6,
      },
      state: 'waiting_for_you',
      time: QUESTION_AT,
    },
    {
      name: 'an answer after the mark is new',
      facts: { lastAnswerSeq: 6, seenThroughSeq: 3 },
      state: 'new_answer',
      time: ANSWER_AT,
    },
    {
      name: 'a failure after the mark is failed',
      facts: { lastFailureSeq: 5, seenThroughSeq: 3 },
      state: 'failed',
      time: FAILURE_AT,
    },
    {
      name: 'a read answer gives no state',
      facts: { lastAnswerSeq: 6, seenThroughSeq: 8 },
      state: null,
      time: null,
    },
  ])('conversation state: $name', ({ facts, state, time }) => {
    const input = { ...IDLE_READ, ...facts };
    expect(conversationState(input)).toBe(state);
    expect(conversationStateAt(input)).toEqual(time);
  });
});

// The command shows only in a conversation where nothing works and whose root did not fail,
// outside a training, with a model answer after the last compaction (or any answer without one).
describe('the compact command is offered', () => {
  const idle = {
    working: false,
    rootStatus: 'waiting',
    training: false,
    answered: true,
  } as const;

  it.each<[string, Partial<Parameters<typeof isCompactable>[0]>, boolean]>([
    ['idle with an answer since the compaction', {}, true],
    ['working', { working: true, rootStatus: 'running' }, false],
    ['a training', { training: true }, false],
  ])('%s', (_, change, expected) => {
    expect(isCompactable({ ...idle, ...change })).toBe(expected);
  });
});
