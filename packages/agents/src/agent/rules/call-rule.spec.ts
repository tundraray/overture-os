import {
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  LIBRARY_RECORD_CONFIRMATION,
  type ScheduleAccess,
} from '@overture-os/contracts';

import {
  type CallRuleFacts,
  callRule,
  type CallRuling,
  planRefusal,
  type PastCall,
  type RepeatCall,
  type RepeatDecision,
  repeatOf,
} from './call-rule';

// chat-scheduling design-server.md KD-3, «How the call rule works» (FR-03). Catches: a `read` run that sends a
// changing call; a `full` run that sends a card that is not a changing kind; a brief refused in a run; a
// conversation's grant matched by its server alone or lost in an ordinary turn.
const SCHEDULE = 'schedule-1';
const CREATE_ISSUE = { server: 'tracker', tool: 'create_issue' };
const DELETE_ISSUE = { server: 'tracker', tool: 'delete_issue' };

function facts(overrides: Partial<CallRuleFacts>): CallRuleFacts {
  return {
    pair: CREATE_ISSUE,
    cardKind: AGENTS_TOOL_CONFIRMATION,
    attendance: { kind: 'user' },
    conversationPairs: [],
    ...overrides,
  };
}

const run = (access: ScheduleAccess): CallRuleFacts['attendance'] => ({
  kind: 'schedule',
  scheduleId: SCHEDULE,
  access,
});

const bySchedule: CallRuling = {
  kind: 'send',
  grant: { kind: 'schedule', scheduleId: SCHEDULE },
};

const unattended = expect.objectContaining({
  kind: 'refuse',
  reason: 'unattended',
}) as CallRuling;

describe('the call rule of a call that needs a card', () => {
  it.each<[string, CallRuleFacts, CallRuling]>([
    [
      'a human turn sends a pair granted in the conversation under its grant',
      facts({ conversationPairs: [CREATE_ISSUE] }),
      { kind: 'send', grant: { kind: 'conversation' } },
    ],
    [
      'a human turn shows the card for another tool of a granted server',
      facts({ conversationPairs: [CREATE_ISSUE], pair: DELETE_ISSUE }),
      { kind: 'card' },
    ],
    [
      'a human turn shows the card of a call no permission covers',
      facts({}),
      { kind: 'card' },
    ],
    [
      'a run nobody attends refuses the call',
      facts({ attendance: { kind: 'nobody' } }),
      unattended,
    ],
    [
      "a read schedule's run sends a deep agent's brief",
      facts({
        attendance: run('read'),
        pair: null,
        cardKind: AGENTS_BRIEF_CONFIRMATION,
      }),
      bySchedule,
    ],
    [
      "a read schedule's run sends a question nobody can answer",
      facts({
        attendance: run('read'),
        pair: null,
        cardKind: AGENTS_QUESTION_CONFIRMATION,
      }),
      bySchedule,
    ],
    [
      "a full schedule's run sends a changing MCP call",
      facts({ attendance: run('full') }),
      bySchedule,
    ],
    [
      "a full schedule's run sends a library write",
      facts({
        attendance: run('full'),
        pair: null,
        cardKind: LIBRARY_RECORD_CONFIRMATION,
      }),
      bySchedule,
    ],
    [
      "a read schedule's run refuses a changing MCP call even when the conversation granted it",
      facts({ attendance: run('read'), conversationPairs: [CREATE_ISSUE] }),
      unattended,
    ],
    [
      "a read schedule's run refuses a library write",
      facts({
        attendance: run('read'),
        pair: null,
        cardKind: LIBRARY_RECORD_CONFIRMATION,
      }),
      unattended,
    ],
    [
      "a full schedule's run refuses a card that is not a changing kind",
      facts({
        attendance: run('full'),
        pair: null,
        cardKind: IDENTITY_INSTRUCTIONS_CONFIRMATION,
      }),
      unattended,
    ],
    // personal-token KD-3: nobody connects a server in a schedule's run, at any level.
    ...(['read', 'full'] as const).map(
      (scheduleAccess): [string, CallRuleFacts, CallRuling] => [
        `a ${scheduleAccess} schedule's run refuses a connection card`,
        facts({
          attendance: run(scheduleAccess),
          pair: null,
          cardKind: AGENTS_CONNECT_CONFIRMATION,
        }),
        unattended,
      ],
    ),
  ])('%s', (_, given, expected) => {
    expect(callRule(given)).toEqual(expected);
  });
});

// Red if a changing call runs before the order of steps is approved, a reading call is refused in plan mode, a call is
// refused once it is over, or `propose_steps` opens a card outside it.
describe('the call rule of plan mode', () => {
  type Facts = Parameters<typeof planRefusal>[0];
  /** The call of a tool that changes something without a card, as `start_agent` does, in plan mode. */
  const CHANGING: Facts = {
    readOnly: false,
    proposesSteps: false,
    cardByArgs: false,
    needsCard: false,
    planMode: true,
  };
  const RUN_CODE = { ...CHANGING, cardByArgs: true };
  const PROPOSE_STEPS = { ...CHANGING, proposesSteps: true, needsCard: true };

  it.each<[string, Facts, string | null]>([
    [
      'refuses a changing call with a card',
      { ...CHANGING, needsCard: true },
      'plan_not_approved',
    ],
    ['refuses a changing call without a card', CHANGING, 'plan_not_approved'],
    [
      'refuses the write class of run_code',
      { ...RUN_CODE, needsCard: true },
      'plan_not_approved',
    ],
    ['runs the read class of run_code', RUN_CODE, null],
    ['runs a reading call', { ...CHANGING, readOnly: true }, null],
    [
      'runs a question to the user',
      { ...CHANGING, readOnly: true, needsCard: true },
      null,
    ],
    ['runs propose_steps on its card', PROPOSE_STEPS, null],
    [
      'refuses propose_steps outside plan mode',
      { ...PROPOSE_STEPS, planMode: false },
      'not_allowed',
    ],
    [
      'runs a changing call outside plan mode',
      { ...CHANGING, needsCard: true, planMode: false },
      null,
    ],
  ])('%s', (_, given, reason) => {
    expect(planRefusal(given)?.reason ?? null).toBe(reason);
  });
});

// UC-7 (KD-5, AC-06.3, DC-7, DC-8, DC-9): the second same call runs with the mark, the third is refused.
const SEARCH: RepeatCall = {
  tool: 'search',
  server: 'logs',
  args: { query: 'timeout', limit: 5 },
};
const LIST_AGENTS: RepeatCall = { tool: 'list_agents', server: null, args: {} };
const START_SCOUT: RepeatCall = {
  tool: 'start_agent',
  server: null,
  args: { name: 'scout' },
};

function past(
  callId: string,
  call: RepeatCall,
  outcome?: PastCall['outcome'],
): PastCall {
  return { callId, ...call, ...(outcome === undefined ? {} : { outcome }) };
}

describe('the repeat rule counts the past same calls', () => {
  it.each<[string, RepeatCall, readonly PastCall[], RepeatDecision]>([
    [
      'no same call: run',
      SEARCH,
      [
        past(
          'c1',
          { ...SEARCH, args: { query: 'other', limit: 5 } },
          'success',
        ),
        past('c2', { ...SEARCH, server: 'tickets' }, 'success'),
        past('c3', { ...SEARCH, tool: 'get' }, 'success'),
      ],
      { kind: 'run' },
    ],
    [
      'one same call: the mark with its id',
      SEARCH,
      [past('c1', SEARCH, 'success')],
      { kind: 'mark', callIds: ['c1'] },
    ],
    [
      'two same calls of any outcome but refused: refuse',
      SEARCH,
      [past('c1', SEARCH, 'transport_failure'), past('c2', SEARCH, 'rejected')],
      { kind: 'refuse', callIds: ['c1', 'c2'] },
    ],
    [
      'the same arguments in another key order: the mark',
      SEARCH,
      [
        past(
          'c1',
          { ...SEARCH, args: { limit: 5, query: 'timeout' } },
          'success',
        ),
      ],
      { kind: 'mark', callIds: ['c1'] },
    ],
    [
      'two same calls refused by the check: run',
      SEARCH,
      [past('c1', SEARCH, 'refused'), past('c2', SEARCH, 'refused')],
      { kind: 'run' },
    ],
    [
      'one same call passed earlier in the same answer: the mark',
      SEARCH,
      [past('c1', SEARCH)],
      { kind: 'mark', callIds: ['c1'] },
    ],
    [
      'list_agents twice before: run',
      LIST_AGENTS,
      [past('c1', LIST_AGENTS, 'success'), past('c2', LIST_AGENTS, 'success')],
      { kind: 'run' },
    ],
    [
      'a built-in tool is counted as well',
      START_SCOUT,
      [past('c1', START_SCOUT, 'success'), past('c2', START_SCOUT, 'success')],
      { kind: 'refuse', callIds: ['c1', 'c2'] },
    ],
  ])('%s', (_case, call, earlier, expected) => {
    expect(repeatOf({ call, past: earlier })).toEqual(expected);
  });
});
