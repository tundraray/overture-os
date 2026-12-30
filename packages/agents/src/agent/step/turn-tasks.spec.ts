import type { NewHistoryEntry } from '../../session/history';

import { turnWorkOf } from './offered-tools';

const ROOT = 'root-1';
const SUBAGENT = 'agent-2';
const SCRIPT = 'script-3';
const AT = new Date('2026-12-30T01:00:00.000Z');

/** A message of the root: of a task at its time, or typed by the user (`null`). */
const message = (trackerTaskId: string | null): NewHistoryEntry => ({
  kind: 'user_message',
  content: {
    text: 'go',
    tools: [],
    ...(trackerTaskId === null ? {} : { trackerTaskId }),
    sentAt: null,
    files: [],
    mentions: [],
    context: null,
    installationId: null,
  },
});
const answer = (tools: number): NewHistoryEntry =>
  ({
    kind: 'model_answer',
    content: {
      text: '',
      toolCalls: Array.from({ length: tools }, (_, index) => ({
        callId: `c${index}`,
      })),
    },
  }) as unknown as NewHistoryEntry;
const report = {
  kind: 'child_report',
  content: { agentId: SUBAGENT },
} as unknown as NewHistoryEntry;
/** The end of a background script. */
const scriptEnd: NewHistoryEntry = {
  kind: 'notice',
  content: { text: 'ended', scriptId: SCRIPT },
};
const result = { kind: 'tool_result', content: {} } as NewHistoryEntry;
const openCard: NewHistoryEntry = {
  kind: 'tool_confirmation',
  content: { callId: 'c0', questionId: 'q', parked: true },
};
/** The end of a history copied from another conversation. */
const forked: NewHistoryEntry = {
  kind: 'event',
  content: { event: 'forked', reason: 'copied', model: null },
};
const END = answer(0);

interface Case {
  readonly name: string;
  readonly history?: readonly NewHistoryEntry[];
  readonly delivered?: readonly NewHistoryEntry[];
  readonly taskId?: string;
  /** The tracker task in the input of the subagent or the script. */
  readonly startedBy?: string;
  readonly expected: object;
}

const USER = { kind: 'user' };
const NIGHT = {
  kind: 'tracker_task',
  trackerTaskId: 'night',
  access: 'full',
};

/** The attendance of a step over a history the database would hold; every task has full access. */
async function attendance(given: Case) {
  const { history = [], delivered = [], taskId = ROOT, startedBy } = given;
  const entries = history.map((entry, index) => ({
    ...entry,
    seq: index + 1,
    createdAt: AT,
  }));
  const input = startedBy === undefined ? {} : { trackerTaskId: startedBy };
  const agent = {
    caller: {
      attendance: { kind: 'user' },
      trackerTaskIds: [],
      ownerId: 'user-1',
    },
    input: taskId === ROOT ? {} : input,
    promptBlocks: { taskAccess: async () => 'full' },
    history: {
      cardsPageBefore: async (_id: string, before = Infinity, limit: number) =>
        entries.filter(({ seq }) => seq < before).slice(-limit),
    },
    tasks: {
      listTree: async () => [
        { taskId: SUBAGENT, input },
        { taskId: SCRIPT, input },
      ],
    },
  } as unknown as Parameters<typeof turnWorkOf>[0];
  const work = await turnWorkOf(
    agent,
    { taskId, rootId: ROOT, ownerId: 'user-1' },
    delivered,
  );
  return work.attendance;
}

// Red if a changing call of the user's own work goes without his card under a task's permission, or if a task's
// night run stops on a card nobody sees.
describe("a task's permission", () => {
  it.each<Case>([
    {
      name: 'holds in the turn its message starts',
      history: [message(null), END],
      delivered: [message('night')],
      expected: NIGHT,
    },
    {
      name: 'holds in a long turn, whose start is pages back',
      history: [
        message(null),
        END,
        message('night'),
        ...Array.from({ length: 60 }, () => [answer(1), result]).flat(),
      ],
      expected: NIGHT,
    },
    {
      name: "is not given in the middle of the user's turn",
      history: [message(null), answer(1), result],
      delivered: [message('night')],
      expected: USER,
    },
    {
      name: 'is not in the turn an answered card starts after it',
      history: [message('night'), END, result],
      expected: USER,
    },
    {
      name: "is not inherited by a fork made in the middle of the task's turn",
      history: [message('night'), answer(1), result, forked],
      delivered: [message(null)],
      expected: USER,
    },
    {
      name: 'only reads when tasks mix in one turn',
      history: [message('night'), answer(1), message('hourly')],
      expected: {
        kind: 'tracker_task',
        trackerTaskId: 'night',
        access: 'read',
        mixed: true,
      },
    },
    {
      name: 'holds in the turn the report of its subagent starts',
      history: [message('night'), END],
      delivered: [report],
      startedBy: 'night',
      expected: NIGHT,
    },
    {
      name: "is not in the turn the report of the user's subagent starts",
      history: [message('night'), END],
      delivered: [report],
      expected: USER,
    },
    {
      name: 'holds in the turn the end of its background script starts, also once that end is written',
      history: [message('night'), END, scriptEnd, answer(1), result],
      startedBy: 'night',
      expected: NIGHT,
    },
    {
      name: "is not in the turn the end of the user's script starts",
      history: [message('night'), END],
      delivered: [scriptEnd],
      expected: USER,
    },
    {
      name: 'holds in the subagent its turn started',
      taskId: SUBAGENT,
      startedBy: 'night',
      expected: NIGHT,
    },
    {
      name: "holds in the turn its message starts while the agent only waits on a card of the user's turn",
      history: [message(null), answer(1), openCard],
      delivered: [message('night')],
      expected: NIGHT,
    },
    {
      name: "is not in the turn the user's message starts while the agent only waits on a card of the task's turn",
      history: [message('night'), answer(1), openCard],
      delivered: [message(null)],
      expected: USER,
    },
    {
      name: "never comes to a subagent of the user's turn",
      history: [message('night')],
      taskId: SUBAGENT,
      expected: USER,
    },
  ])('$name', async (given) => {
    expect(await attendance(given)).toEqual(given.expected);
  });
});
