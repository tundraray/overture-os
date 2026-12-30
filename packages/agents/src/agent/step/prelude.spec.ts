import type { CallState } from '../../session/call-state';

import type { ParkedCall } from './parked-calls';
import { closingCalls, type StepPlan } from './prelude';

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

const PLAN = {
  interrupted: false,
  compact: false,
  continuation: undefined,
  open: [call('requested')],
  parked: PARKED,
};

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
  ])('%s', (_, plan, expected) => {
    expect(
      closingCalls({ ...PLAN, ...plan }).map(({ callId }) => callId),
    ).toEqual(expected);
  });
});
