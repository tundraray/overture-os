import type { NewHistoryEntry } from '../../session/history';
import { revivedInputOf } from '../../session/sessions';
import type { TrackerWork } from '../../session/task-tree';
import { inheritedWork } from '../../tools/tool';
import { PromptBlocks } from '../prompt-blocks';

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
  /** The tracker tasks whose run started the subagent or the script, in its input. */
  readonly startedBy?: readonly string[];
  /** Every tracker task that input names. */
  readonly worksFor?: readonly string[];
  /** What the turn that woke the subagent, finished by then, gives it. */
  readonly wokenBy?: TrackerWork;
  readonly expected: object;
}

const USER = { kind: 'user' };

const NIGHT = {
  kind: 'tracker_task',
  trackerTaskId: 'night',
  access: 'full',
};

const MIXED = {
  kind: 'tracker_task',
  trackerTaskId: 'night',
  access: 'read',
  mixedWith: ['hourly'],
};

/** The access of the tracker tasks of `user-1`, all full; a deleted task is absent. */
const PROMPT_BLOCKS = new PromptBlocks(
  {} as never,
  {} as never,
  {} as never,
  {
    findWork: async (id: string, ownerId: string) =>
      ownerId === 'user-1' && (id === 'night' || id === 'hourly')
        ? { access: 'full' }
        : undefined,
  } as never,
  {} as never,
  {} as never,
  {} as never,
);

/** Who attends a step over a history the database would hold, and the tasks it works for. */
async function workOf(given: Case) {
  const {
    history = [],
    delivered = [],
    taskId = ROOT,
    startedBy,
    worksFor,
    wokenBy,
  } = given;

  const entries = history.map((entry, index) => ({
    ...entry,
    seq: index + 1,
    createdAt: AT,
  }));

  const started = {
    ...(startedBy === undefined ? {} : { grantingTaskIds: startedBy }),
    ...(worksFor === undefined ? {} : { trackerTaskIds: worksFor }),
  };

  const input =
    wokenBy === undefined ? started : revivedInputOf(started, wokenBy);

  const agent = {
    caller: {
      attendance: { kind: 'user' },
      trackerTaskIds: [],
      ownerId: 'user-1',
    },
    input: taskId === ROOT ? {} : input,
    promptBlocks: PROMPT_BLOCKS,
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

  return turnWorkOf(
    agent,
    { taskId, rootId: ROOT, ownerId: 'user-1' },
    delivered,
  );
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
      expected: MIXED,
    },
    {
      name: "ends in a finished subagent the user's turn wakes",
      taskId: SUBAGENT,
      startedBy: ['night'],
      wokenBy: {},
      expected: USER,
    },
    {
      name: "is not in the turn the report of a subagent the user's turn woke starts",
      history: [message('night'), END],
      delivered: [report],
      startedBy: ['night'],
      wokenBy: {},
      expected: USER,
    },
    {
      name: 'gives way to that of the task whose run wakes the finished subagent',
      taskId: SUBAGENT,
      startedBy: ['hourly'],
      wokenBy: { grantingTaskIds: ['night'] },
      expected: NIGHT,
    },
    {
      name: 'only reads in a subagent of a turn of two tasks',
      taskId: SUBAGENT,
      startedBy: ['night', 'hourly'],
      expected: MIXED,
    },
    {
      name: 'only reads in the turn the report of that subagent starts',
      history: [message('night'), message('hourly'), END],
      delivered: [report],
      startedBy: ['night', 'hourly'],
      expected: MIXED,
    },
    {
      name: "only reads once the report of another task's subagent comes to the turn",
      history: [message('night'), answer(1), result],
      delivered: [report],
      startedBy: ['hourly'],
      expected: MIXED,
    },
    {
      name: 'only reads once the task is deleted',
      history: [message('deleted'), answer(1), result],
      expected: {
        kind: 'tracker_task',
        trackerTaskId: 'deleted',
        access: 'read',
      },
    },
    {
      name: 'holds in the turn the report of its subagent starts',
      history: [message('night'), END],
      delivered: [report],
      startedBy: ['night'],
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
      startedBy: ['night'],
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
      startedBy: ['night'],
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
    expect((await workOf(given)).attendance).toEqual(given.expected);
  });
});

// Red if an agent started for a task is not known to work for it, so the run ends before the agent does, or if it gets
// the permission of a task its turn does not have.
describe('what an agent started in the turn carries', () => {
  it.each<Case>([
    {
      name: "the task of its turn and that task's permission",
      history: [message('night'), answer(1)],
      expected: { grantingTaskIds: ['night'], trackerTaskIds: ['night'] },
    },
    {
      name: 'both tasks of one turn and the permission of both',
      history: [message('night'), message('hourly'), answer(1)],
      expected: {
        grantingTaskIds: ['night', 'hourly'],
        trackerTaskIds: ['night', 'hourly'],
      },
    },
    {
      name: "a task whose message came in the middle of the user's turn, without its permission",
      history: [message(null), answer(1), result, message('night'), answer(1)],
      expected: { trackerTaskIds: ['night'] },
    },
    {
      name: 'the tasks of the agent whose report opened the turn',
      history: [message(null), END, report, answer(1)],
      worksFor: ['night', 'hourly'],
      expected: { trackerTaskIds: ['night', 'hourly'] },
    },
    {
      name: 'its own tasks and those of the turn that woke the agent, when it starts one itself',
      taskId: SUBAGENT,
      startedBy: ['night'],
      worksFor: ['night'],
      wokenBy: { grantingTaskIds: ['hourly'], trackerTaskIds: ['hourly'] },
      expected: {
        grantingTaskIds: ['hourly'],
        trackerTaskIds: ['night', 'hourly'],
      },
    },
    {
      name: "nothing in the turn the user's message opens after a task's",
      history: [message('night'), END, message(null), answer(1)],
      expected: {},
    },
  ])('$name', async (given) => {
    expect(inheritedWork(await workOf(given))).toEqual(given.expected);
  });
});
