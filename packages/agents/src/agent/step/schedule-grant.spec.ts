import { CODE_RUN_TASK_TYPE } from '@overture-os/contracts';

import type { NewHistoryEntry } from '../../session/history';

import { attendanceOf } from './offered-tools';

const ROOT = 'root-1';
const SUBAGENT = 'agent-2';
const SCRIPT = 'script-3';
const AT = new Date('2026-12-30T01:00:00.000Z');

/** A message of the root: of a schedule, or typed by the user (`null`). */
const message = (scheduleId: string | null): NewHistoryEntry => ({
  kind: 'user_message',
  content: {
    text: 'go',
    tools: [],
    schedule:
      scheduleId === null ? null : { scheduleId, name: 'Night', manual: false },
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
  /** The schedule in the input of the subagent or the script. */
  readonly startedBy?: string;
  readonly expected: object;
}

const USER = { kind: 'user' };
const NIGHT = { kind: 'schedule', scheduleId: 'night', access: 'full' };

/** The attendance of a step over a history the database would hold; every schedule has full access. */
function attendance(given: Case) {
  const { history = [], delivered = [], taskId = ROOT, startedBy } = given;
  const entries = history.map((entry, index) => ({
    ...entry,
    seq: index + 1,
    createdAt: AT,
  }));
  const input = startedBy === undefined ? {} : { scheduleId: startedBy };
  const agent = {
    caller: { attendance: { kind: 'user' }, ownerId: 'user-1' },
    input: taskId === ROOT ? {} : input,
    promptBlocks: { scheduleAccess: async () => 'full' },
    history: {
      cardsPageBefore: async (_id: string, before = Infinity, limit: number) =>
        entries.filter(({ seq }) => seq < before).slice(-limit),
    },
    tasks: {
      get: async (id: string) => ({
        taskId: id,
        ...(id === SCRIPT
          ? {
              type: CODE_RUN_TASK_TYPE,
              input: {
                callId: 'c0',
                title: 'Count errors',
                script: null,
                startedAt: AT.toISOString(),
                ...input,
              },
            }
          : { type: 'agent', input }),
      }),
    },
  } as unknown as Parameters<typeof attendanceOf>[0];
  return attendanceOf(
    agent,
    { taskId, rootId: ROOT, ownerId: 'user-1' },
    delivered,
  );
}

// Red if a changing call of the user's own work goes without his card under a schedule's permission, or if a schedule's
// night run stops on a card nobody sees.
describe("a schedule's permission", () => {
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
      name: "is not inherited by a fork made in the middle of the schedule's turn",
      history: [message('night'), answer(1), result, forked],
      delivered: [message(null)],
      expected: USER,
    },
    {
      name: 'only reads when schedules mix in one turn',
      history: [message('night'), answer(1), message('hourly')],
      expected: {
        kind: 'schedule',
        scheduleId: 'night',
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
      name: "is not in the turn the user's message starts while the agent only waits on a card of the schedule's turn",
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
