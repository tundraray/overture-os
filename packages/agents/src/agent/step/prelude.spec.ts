import type { StepContext } from '@overture-os/runtime';

import type { Session } from '../../session';
import type { CallState } from '../../session/call-state';
import type { BaseAgent } from '../base-agent';

import type { ParkedCall } from './parked-calls';
import { preludeOf, type StepPlan } from './prelude';

const call = (callId: string): CallState => ({
  callId,
  origin: { kind: 'model' },
  answerSeq: 2,
  position: 0,
  tool: 'create_issue',
  server: 'tracker',
  args: {},
  state: 'awaiting_confirmation',
  sentAt: null,
  delegation: null,
  result: null,
});

const PARKED: readonly ParkedCall[] = [
  { call: call('open'), card: 'open' },
  { call: call('dropped'), card: 'dropped' },
  {
    call: call('approved'),
    card: 'decided',
    decision: { callId: 'approved', approve: true, allowInConversation: false },
  },
];

const PLAN: StepPlan = {
  interrupted: false,
  compact: false,
  otherMessages: false,
  continuation: undefined,
  choice: null,
  version: null,
  open: [call('requested')],
  parked: PARKED,
};

/** The ids of the calls the prelude of the step writes as closed. */
async function closedBy(plan: StepPlan): Promise<string[]> {
  const closed: string[] = [];

  const callRecords = {
    interruptedPreview: async (_taskId: string, calls: readonly CallState[]) =>
      calls.map(() => ({ kind: 'tool_result' })),
    closeInterrupted: async (_caller: unknown, calls: readonly CallState[]) => {
      closed.push(...calls.map(({ callId }) => callId));
    },
  };

  const prelude = await preludeOf(
    { callRecords, caller: {} } as unknown as Pick<
      BaseAgent,
      'callRecords' | 'caller'
    >,
    { taskId: 'agent' } as StepContext,
    { interrupted: false } as Session,
    plan,
  );

  await prelude?.write();
  return closed;
}

// Red if an approved action still runs after the user stopped the assistant, if a stop takes away a card he has not
// answered, or if a compaction drops what he has approved.
describe('the calls a step closes before its work', () => {
  it.each<[string, Partial<StepPlan>, readonly string[]]>([
    ['an ordinary step: only a dropped card', {}, ['dropped']],
    [
      'an interrupt: the approved calls too, not the open card',
      { interrupted: true },
      ['dropped', 'approved', 'requested'],
    ],
    [
      'a stop: as an interrupt',
      { continuation: { stop: { withParent: false } } },
      ['dropped', 'approved', 'requested'],
    ],
    [
      'a compaction: the approved calls wait for the next step',
      { compact: true },
      ['dropped', 'requested'],
    ],
  ])('%s', async (_, plan, expected) => {
    expect(await closedBy({ ...PLAN, ...plan })).toEqual(expected);
  });
});
