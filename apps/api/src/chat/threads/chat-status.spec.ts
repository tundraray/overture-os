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
  expected: { status: ChatStatus; failureReason: string | null };
};

// design-chat.md, State Transitions: the composer's status follows the root's view and its task. data-model
// design-runtime.md, DC-38: a root waiting for its children is `awaiting_confirmation` only
// with an open question, which its view carries.
describe('chat status', () => {
  it.each<Row>([
    {
      name: 'root interrupted',
      root: { status: 'interrupted', failureReason: null },
      task: { status: 'waiting', waitReason: 'messages' },
      expected: { status: 'interrupted', failureReason: null },
    },
    {
      name: 'root waits for its children with an open question',
      root: { status: 'awaiting_confirmation', failureReason: null },
      task: { status: 'waiting', waitReason: 'children' },
      expected: { status: 'awaiting_confirmation', failureReason: null },
    },
    {
      name: 'root waits for its children without an open question',
      root: { status: 'working', failureReason: null },
      task: { status: 'waiting', waitReason: 'children' },
      expected: { status: 'working', failureReason: null },
    },
    {
      name: 'root failed on the turn limit',
      root: { status: 'failed', failureReason: 'turn_limit' },
      task: { status: 'failed', waitReason: null },
      expected: { status: 'failed', failureReason: 'turn_limit' },
    },
    {
      name: 'root stopped other than by delete',
      root: { status: 'stopped', failureReason: null },
      task: { status: 'stopped', waitReason: null },
      expected: { status: 'idle', failureReason: null },
    },
    {
      name: 'root completed',
      root: { status: 'completed', failureReason: null },
      task: { status: 'completed', waitReason: null },
      expected: { status: 'idle', failureReason: null },
    },
    {
      name: 'root waits for messages',
      root: { status: 'working', failureReason: null },
      task: { status: 'waiting', waitReason: 'messages' },
      expected: { status: 'idle', failureReason: null },
    },
    {
      name: 'root running',
      root: { status: 'working', failureReason: null },
      task: { status: 'running', waitReason: null },
      expected: { status: 'working', failureReason: null },
    },
  ])(
    "chat status follows the root's task and view: $name",
    ({ root, task, expected }) => {
      expect(chatStatus({ root, task, training: false })).toEqual(expected);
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
      name: 'the root answering is working, though an answer is unread',
      facts: { rootAnswering: true, lastAnswerSeq: 4 },
      state: 'working',
      time: null,
    },
    {
      name: 'an agent under an idle root is working',
      facts: { agentsWorking: true },
      state: 'working',
      time: null,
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
      name: 'an answer, then a failure is failed',
      facts: { lastAnswerSeq: 3, lastFailureSeq: 5, seenThroughSeq: 1 },
      state: 'failed',
      time: FAILURE_AT,
    },
    {
      name: 'a failure, then an answer is a new answer',
      facts: { lastFailureSeq: 4, lastAnswerSeq: 7, seenThroughSeq: 2 },
      state: 'new_answer',
      time: ANSWER_AT,
    },
    {
      name: 'a read failure gives no state',
      facts: { lastFailureSeq: 5, lastAnswerSeq: 2, seenThroughSeq: 5 },
      state: null,
      time: null,
    },
    {
      name: 'a read answer gives no state',
      facts: { lastAnswerSeq: 6, seenThroughSeq: 8 },
      state: null,
      time: null,
    },
    {
      name: 'a conversation without answers gives no state',
      facts: {},
      state: null,
      time: null,
    },
  ])('conversation state: $name', ({ facts, state, time }) => {
    const input = { ...IDLE_READ, ...facts };
    expect(conversationState(input)).toBe(state);
    expect(conversationStateAt(input)).toEqual(time);
  });
});

// context-compaction KD-10, AC-07.1, AC-07.2: the command shows only in an idle conversation whose root did not fail,
// outside a training, with a model answer after the last compaction (or any answer without one) and no open `task` call.
describe('the compact command is offered', () => {
  const idle = {
    state: null,
    rootStatus: 'waiting',
    training: false,
    answered: true,
    delegating: false,
  } as const;
  it.each<[string, Partial<Parameters<typeof isCompactable>[0]>, boolean]>([
    ['idle with an answer since the compaction', {}, true],
    ['an unread answer is idle too', { state: 'new_answer' }, true],
    ['a stopped root with an answer', { rootStatus: 'stopped' }, true],
    ['working', { state: 'working', rootStatus: 'running' }, false],
    ['waiting for the user', { state: 'waiting_for_you' }, false],
    ['the root failed', { state: 'failed', rootStatus: 'failed' }, false],
    ['a training', { training: true }, false],
    ['no answer since the compaction', { answered: false }, false],
    [
      'a stopped root with an open task call',
      { rootStatus: 'stopped', delegating: true },
      false,
    ],
  ])('%s', (_, change, expected) => {
    expect(isCompactable({ ...idle, ...change })).toBe(expected);
  });
});
