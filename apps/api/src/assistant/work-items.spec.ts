import { QUESTION_TASK_TYPE } from '@overture-os/runtime';

import { taskRow } from '../../test/support/tracker-store';

import { workItems } from './work-items';
import type { WorkRecords } from './work-records';

const at = (minute: number) =>
  new Date(Date.parse('2026-12-10T12:00:00.000Z') + minute * 60_000);

interface Chat {
  readonly answerSeq?: number;
  readonly failureSeq?: number;
  readonly card?: boolean;
}

/** The records of a user with one conversation that has nothing read, and the tasks that wrote to it. */
function recordsOf(
  { answerSeq, failureSeq, card = false }: Chat,
  { tasks, taskLinks }: Partial<Pick<WorkRecords, 'tasks' | 'taskLinks'>>,
): WorkRecords {
  return {
    conversations: [
      {
        root: { rootId: 'chat', title: 'Orders', createdAt: at(0) },
        facts: {
          rootId: 'chat',
          rootAnswering: false,
          agentsWorking: false,
          seenThroughSeq: 0,
          lastAnswerSeq: answerSeq ?? null,
          lastAnswerAt: answerSeq === undefined ? null : at(answerSeq),
          lastFailureSeq: failureSeq ?? null,
          lastFailureAt: failureSeq === undefined ? null : at(failureSeq),
          lastFailureReason: null,
          questionOpenedAt: card ? at(5) : null,
        },
        delayedUntil: null,
      },
    ],
    assistant: null,
    activities: [],
    unfinished: card
      ? [
          {
            taskId: 'card',
            type: QUESTION_TASK_TYPE,
            rootId: 'chat',
            createdAt: at(5),
            input: {
              kind: 'tool',
              payload: {
                agentId: 'chat',
                description: 'Orders',
                callId: 'call-1',
                tool: 'close_order',
                server: null,
                args: {},
                content: {},
              },
            },
          },
        ]
      : [],
    waitingForSlot: new Set(),
    tasks: tasks ?? [],
    taskLinks: taskLinks ?? [],
  } as unknown as WorkRecords;
}

/** What an overview names: an item, why it is there and the record the cause is in. */
const named = (records: WorkRecords) =>
  workItems(records).map(
    ({ path, state }) => `${path}: ${state.cause.kind} in ${state.place.path}`,
  );

// Red if the conversation of a done task is named for its unread answer alone, or its failure or card is lost.
it.each<{ name: string; chat: Chat; items: string[] }>([
  { name: 'an unread answer', chat: { answerSeq: 3 }, items: [] },
  {
    name: 'a failure after the answer',
    chat: { answerSeq: 3, failureSeq: 4 },
    items: ['/chat/chat: failed in /chat/chat'],
  },
  {
    name: 'an open card',
    chat: { answerSeq: 3, card: true },
    items: ['/chat/chat: card in /chat/chat'],
  },
])('the conversation of a done task with $name', ({ chat, items }) => {
  const records = recordsOf(chat, {
    taskLinks: [{ conversationId: 'chat', taskId: 'done-task' }],
  });

  expect(named(records)).toEqual(items);
});

// Red if the card a run opened in a conversation the user chose is named twice, or the conversation stays hidden in the
// task after the run is answered.
it.each<{
  name: string;
  chat: Chat;
  answerSeq: number | null;
  items: string[];
}>([
  {
    name: 'waits for an answer: the card once, in the task',
    chat: { card: true },
    answerSeq: null,
    items: ['/tasks/orders: card in /chat/chat'],
  },
  {
    name: 'is answered: the conversation on its own',
    chat: { answerSeq: 6 },
    answerSeq: 6,
    items: [
      '/chat/chat: unread_answer in /chat/chat',
      '/tasks/orders: next_run in /tasks/orders',
    ],
  },
])('a run in the chosen conversation $name', ({ chat, answerSeq, items }) => {
  const records = recordsOf(chat, {});
  const [conversation] = records.conversations;

  const tasks = [
    {
      row: { task: taskRow({ id: 'orders', conversationId: 'chat' }) },
      lastRun: {
        run: {
          conversationId: 'chat',
          answerSeq,
          refusal: null,
          createdAt: at(1),
        },
        conversationOpen: true,
      },
      facts: answerSeq === null ? conversation?.facts : undefined,
      failure: null,
    },
  ] as unknown as WorkRecords['tasks'];

  expect(named({ ...records, tasks })).toEqual(items);
});
