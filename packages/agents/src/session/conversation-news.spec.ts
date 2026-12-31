import { createLogger } from '@overture-os/common';
import type { TrackerTaskRow } from '@overture-os/db';

import { ConversationNews } from './conversation-news';

const ROOT = '00000000-0000-4000-8000-000000000001';
const AGENT = '00000000-0000-4000-8000-000000000002';

/** An agent or a script under the root and the tracker tasks it works for. */
const child = (status: string, trackerTaskIds?: readonly string[]) => ({
  taskId: AGENT,
  type: 'agent',
  status,
  input: trackerTaskIds === undefined ? {} : { trackerTaskIds },
});

const REPORT = {
  kind: 'child_finished',
  payload: { taskId: AGENT, status: 'completed', durationMs: 1 },
};

const message = (trackerTaskId?: string) => ({
  kind: 'user_message',
  payload: trackerTaskId === undefined ? {} : { trackerTaskId },
});

interface Case {
  readonly name: string;
  /** The tracker tasks whose runs wait for an answer in the conversation. */
  readonly runs: readonly string[];
  /** The task whose run opened the conversation. */
  readonly openedBy?: string;
  readonly children?: readonly object[];
  readonly waiting?: readonly object[];
  readonly answered: readonly string[];
}

/** The tasks whose runs got the root's answer. */
async function answeredTasks(given: Case): Promise<string[]> {
  const { runs, openedBy, children = [], waiting = [] } = given;
  const answered: string[] = [];

  const news = new ConversationNews(
    {
      followedByAssistant: async () => false,
    } as never,
    {} as never,
    {
      listTree: async () => [
        { taskId: ROOT, type: 'chat', status: 'running', input: {} },
        ...children,
      ],
    } as never,
    { listPending: async () => waiting } as never,
    {
      unansweredIn: async () =>
        runs.map((id) => ({
          runId: `run of ${id}`,
          task: { id, ownerId: 'anna', rule: null } as TrackerTaskRow,
          openedByTask: id === openedBy,
        })),
      setAnswer: async (runId, answerSeq) => {
        answered.push(`${runId}: ${answerSeq}`);
      },
    },
    { change: async () => undefined },
    createLogger({ sinks: [], minLevel: 'error' }),
  );

  await news.answered({ rootId: ROOT, ownerId: 'anna', answerSeq: 7 });
  return answered;
}

// Red if a run is done with an answer given while its work goes on, or the work of one task holds the run of another.
describe("the root's answer goes to the run of a task", () => {
  it.each<Case>([
    {
      name: 'when nothing else works in the conversation the run opened',
      runs: ['morning'],
      openedBy: 'morning',
      children: [child('completed')],
      answered: ['run of morning: 7'],
    },
    {
      name: 'not while any agent works in the conversation the run opened',
      runs: ['morning'],
      openedBy: 'morning',
      children: [child('running')],
      answered: [],
    },
    {
      name: 'not while a message of the user waits in the conversation the run opened',
      runs: ['morning'],
      openedBy: 'morning',
      waiting: [message()],
      answered: [],
    },
    {
      name: "though an agent of the user's own work goes on in the chosen conversation",
      runs: ['morning'],
      children: [child('running')],
      answered: ['run of morning: 7'],
    },
    {
      name: 'but not to the run of another task whose agent works in the chosen conversation',
      runs: ['morning', 'hourly'],
      children: [child('waiting', ['hourly'])],
      answered: ['run of morning: 7'],
    },
    {
      name: 'to neither of two tasks of one turn while the agent it started works',
      runs: ['morning', 'hourly'],
      children: [child('running', ['morning', 'hourly'])],
      answered: [],
    },
    {
      name: 'not while the report of its agent waits to be answered',
      runs: ['morning', 'hourly'],
      children: [child('completed', ['hourly'])],
      waiting: [REPORT],
      answered: ['run of morning: 7'],
    },
    {
      name: 'not while its own message waits to be answered',
      runs: ['morning', 'hourly'],
      waiting: [message('hourly'), message()],
      answered: ['run of morning: 7'],
    },
  ])('$name', async (given) => {
    expect(await answeredTasks(given)).toEqual(given.answered);
  });
});
