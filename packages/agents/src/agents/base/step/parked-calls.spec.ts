import type { Task } from '@overture-os/runtime';

import type { CallRecord } from '../../../session/history';
import type { BaseAgent } from '../base-agent';

import { readParkedCalls } from './parked-calls';

const AT = new Date('2026-12-30T10:00:00.000Z');
const CTX = { taskId: 'assistant-1', ownerId: 'user-1' };

const card = (seq: number, callId: string): CallRecord => ({
  seq,
  kind: 'tool_confirmation',
  createdAt: AT,
  content: { callId, questionId: `q-${callId}`, parked: true },
});

const sent = (seq: number, callId: string, args: unknown): CallRecord => ({
  seq,
  kind: 'tool_sent',
  createdAt: AT,
  content: { callId, startedAt: AT.toISOString(), args },
});

const question = (
  callId: string,
  end: Pick<Task, 'status'> & { result?: unknown },
): Partial<Task> => ({
  taskId: `q-${callId}`,
  input: {
    kind: 'agents.tool_confirmation',
    payload: {
      agentId: CTX.taskId,
      description: 'assistant',
      callId,
      tool: 'create_issue',
      server: 'tracker',
      args: { title: callId },
      content: { shown: callId },
    },
  },
  ...end,
});

/** The parked calls of an agent whose history holds only the cards' records: the answers that made them are compacted. */
function read(records: CallRecord[], questions: Partial<Task>[]) {
  const agent = {
    history: { unansweredCards: async () => records },
    tasks: {
      get: async (id: string) => questions.find(({ taskId }) => taskId === id),
    },
  } as unknown as Pick<BaseAgent, 'history' | 'tasks'>;

  return readParkedCalls(agent, CTX);
}

const parkedCall = (callId: string) => ({
  callId,
  tool: 'create_issue',
  server: 'tracker',
  args: { title: callId },
  state: 'awaiting_confirmation',
});

describe('a parked call is read from its card and its question, without the answer that made it', () => {
  it.each<[string, Pick<Task, 'status'> & { result?: unknown }, object]>([
    ['an unanswered card is open', { status: 'waiting' }, { card: 'open' }],
    [
      'an approval keeps the edited arguments and what the card showed',
      {
        status: 'completed',
        result: { approve: true, args: { title: 'edited' } },
      },
      {
        card: 'decided',
        decision: {
          callId: 'c1',
          approve: true,
          allowInConversation: false,
          args: { title: 'edited' },
          confirmed: { shown: 'c1' },
        },
      },
    ],
    [
      'a refusal keeps the comment',
      { status: 'completed', result: { approve: false, comment: 'not now' } },
      {
        card: 'decided',
        decision: {
          callId: 'c1',
          approve: false,
          allowInConversation: false,
          confirmed: { shown: 'c1' },
          comment: 'not now',
        },
      },
    ],
    ['a stopped card is dropped', { status: 'stopped' }, { card: 'dropped' }],
  ])('%s', async (_, end, expected) => {
    expect(await read([card(7, 'c1')], [question('c1', end)])).toMatchObject([
      { call: parkedCall('c1'), ...expected },
    ]);
  });

  it('gives both of two answered cards, in the order of the cards', async () => {
    const approved = {
      status: 'completed',
      result: { approve: true },
    } as const;

    const parked = await read(
      [card(7, 'c1'), card(8, 'c2')],
      [question('c2', approved), question('c1', approved)],
    );

    expect(
      parked.map((each) => [
        each.call.callId,
        each.card === 'decided' ? each.decision.callId : null,
      ]),
    ).toEqual([
      ['c1', 'c1'],
      ['c2', 'c2'],
    ]);
  });

  it('a decided call that went out before a restart is in sending with the arguments it went out with', async () => {
    const [parked] = await read(
      [card(7, 'c1'), sent(9, 'c1', { title: 'edited' })],
      [question('c1', { status: 'completed', result: { approve: true } })],
    );

    expect(parked!.call).toMatchObject({
      state: 'sending',
      args: { title: 'edited' },
      sentAt: AT.toISOString(),
    });
  });
});
