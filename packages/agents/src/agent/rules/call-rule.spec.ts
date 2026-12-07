import {
  AGENTS_ACTION_PLAN_CONFIRMATION,
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  LIBRARY_RECORD_CONFIRMATION,
} from '@overture-os/contracts';

import {
  type CallRuleFacts,
  callRule,
  type CallRuling,
  type OfferFacts,
  planRefusal,
  toolOffer,
  type ToolOffer,
  type PastCall,
  type RepeatCall,
  type RepeatDecision,
  repeatOf,
} from './call-rule';
import type { Attendance } from '../../tools/tool';

// chat-scheduling design-server.md KD-3, «How the call rule works» (FR-03). Catches: a `read` run that sends a
// changing call; a `full` run that sends a card that is not a changing kind; a brief refused in a run; a
// conversation's grant matched by its server alone or lost in an ordinary turn.
const ROOT = 'root-1';
const SCHEDULE = 'schedule-1';
const CREATE_ISSUE = { server: 'tracker', tool: 'create_issue' };
const DELETE_ISSUE = { server: 'tracker', tool: 'delete_issue' };

function facts(overrides: Partial<CallRuleFacts>): CallRuleFacts {
  return {
    rootId: ROOT,
    pair: CREATE_ISSUE,
    cardKind: AGENTS_TOOL_CONFIRMATION,
    scheduleId: null,
    scheduleAccess: 'read',
    conversationPairs: [],
    ...overrides,
  };
}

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
      {
        kind: 'send',
        grant: { kind: 'conversation', rootId: ROOT, pair: CREATE_ISSUE },
      },
    ],
    [
      'a human turn shows the card for another tool of a granted server',
      facts({ conversationPairs: [CREATE_ISSUE], pair: DELETE_ISSUE }),
      { kind: 'card' },
    ],
    [
      'a human turn shows the card of a full schedule’s changing call',
      facts({ scheduleAccess: 'full' }),
      { kind: 'card' },
    ],
    [
      "a read schedule's run sends a deep agent's brief",
      facts({
        scheduleId: SCHEDULE,
        pair: null,
        cardKind: AGENTS_BRIEF_CONFIRMATION,
      }),
      bySchedule,
    ],
    [
      "a read schedule's run sends a question nobody can answer",
      facts({
        scheduleId: SCHEDULE,
        pair: null,
        cardKind: AGENTS_QUESTION_CONFIRMATION,
      }),
      bySchedule,
    ],
    [
      "a full schedule's run sends a changing MCP call",
      facts({ scheduleId: SCHEDULE, scheduleAccess: 'full' }),
      bySchedule,
    ],
    [
      "a full schedule's run sends a library write",
      facts({
        scheduleId: SCHEDULE,
        scheduleAccess: 'full',
        pair: null,
        cardKind: LIBRARY_RECORD_CONFIRMATION,
      }),
      bySchedule,
    ],
    [
      "a read schedule's run refuses a changing MCP call even when the conversation granted it",
      facts({ scheduleId: SCHEDULE, conversationPairs: [CREATE_ISSUE] }),
      unattended,
    ],
    [
      "a read schedule's run refuses a library write",
      facts({
        scheduleId: SCHEDULE,
        pair: null,
        cardKind: LIBRARY_RECORD_CONFIRMATION,
      }),
      unattended,
    ],
    [
      "a full schedule's run refuses a card that is not a changing kind",
      facts({
        scheduleId: SCHEDULE,
        scheduleAccess: 'full',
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
          scheduleId: SCHEDULE,
          scheduleAccess,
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

// Who answers the step's cards: the user's own turn, a schedule's run at each level, and nobody (a training tree).
const USER: Attendance = { kind: 'user' };
const READ_RUN: Attendance = {
  kind: 'schedule',
  scheduleId: SCHEDULE,
  access: 'read',
};
const FULL_RUN: Attendance = {
  kind: 'schedule',
  scheduleId: SCHEDULE,
  access: 'full',
};
const NOBODY: Attendance = { kind: 'nobody' };

// The owner's rule: a tool that cannot be called now is not shown to the model. Catches: a tool offered in a run
// that refuses every call of it (the model spends a step on a refusal), `ask_user` offered where nobody answers,
// and the opposite — a tool hidden though its calls run (a `full` run's changing tools, a brief, a reading tool,
// anything in the user's own turn, a changing MCP tool of a training tree, which ends `recorded`).
function offer(overrides: Partial<OfferFacts>): OfferFacts {
  return {
    cardKind: null,
    cardByArgs: false,
    attendedOnly: false,
    readOnly: false,
    proposesSteps: false,
    startsTrainer: false,
    awaitsTrainer: false,
    planMode: false,
    attendance: USER,
    ...overrides,
  };
}

const offered: ToolOffer = { kind: 'offered' };
const hiddenUnattended: ToolOffer = { kind: 'hidden', reason: 'unattended' };
const nobodyToAnswer: ToolOffer = {
  kind: 'hidden',
  reason: 'nobody_to_answer',
};

// The tools as `offerFactsOf` reads them.
const CHANGING_MCP = { cardKind: AGENTS_TOOL_CONFIRMATION };
const WRITE_SCRIPT = CHANGING_MCP;
const RECORD_WRITE = { cardKind: LIBRARY_RECORD_CONFIRMATION };
const SET_INSTRUCTIONS = { cardKind: IDENTITY_INSTRUCTIONS_CONFIRMATION };
const ASK_USER = { cardKind: AGENTS_QUESTION_CONFIRMATION, readOnly: true };
const CONNECT_SERVER = {
  cardKind: AGENTS_CONNECT_CONFIRMATION,
  readOnly: true,
};
const START_DEEP_AGENT = { cardKind: AGENTS_BRIEF_CONFIRMATION };
const RUN_CODE = { cardKind: AGENTS_TOOL_CONFIRMATION, cardByArgs: true };
const MANAGE_SCHEDULE = { attendedOnly: true };
const READING = { readOnly: true };
const START_AGENT = {};
const PROPOSE_STEPS = {
  cardKind: AGENTS_ACTION_PLAN_CONFIRMATION,
  proposesSteps: true,
};
const planNotApproved: ToolOffer = {
  kind: 'hidden',
  reason: 'plan_not_approved',
};

describe('the offer of a tool to the model', () => {
  it.each<[string, OfferFacts, ToolOffer]>([
    [
      'a read run hides a changing MCP tool and a write script',
      offer({ ...CHANGING_MCP, attendance: READ_RUN }),
      hiddenUnattended,
    ],
    [
      'a read run hides a library write',
      offer({ ...RECORD_WRITE, attendance: READ_RUN }),
      hiddenUnattended,
    ],
    [
      'a read run offers run_code without its write class',
      offer({ ...RUN_CODE, attendance: READ_RUN }),
      { kind: 'without_card' },
    ],
    [
      'a full run offers a changing MCP tool and a write script',
      offer({ ...WRITE_SCRIPT, attendance: FULL_RUN }),
      offered,
    ],
    [
      'a full run offers a library write',
      offer({ ...RECORD_WRITE, attendance: FULL_RUN }),
      offered,
    ],
    [
      'a full run offers run_code whole',
      offer({ ...RUN_CODE, attendance: FULL_RUN }),
      offered,
    ],
    [
      'a full run hides a card that is not a changing kind',
      offer({ ...SET_INSTRUCTIONS, attendance: FULL_RUN }),
      hiddenUnattended,
    ],
    [
      'a full run hides a tool of the user’s own turn',
      offer({ ...MANAGE_SCHEDULE, attendance: FULL_RUN }),
      hiddenUnattended,
    ],
    [
      'a full run hides a question',
      offer({ ...ASK_USER, attendance: FULL_RUN }),
      nobodyToAnswer,
    ],
    [
      'a read run offers a brief',
      offer({ ...START_DEEP_AGENT, attendance: READ_RUN }),
      offered,
    ],
    [
      'a read run offers a tool without a card',
      offer({ attendance: READ_RUN }),
      offered,
    ],
    [
      'a training tree hides a question',
      offer({ ...ASK_USER, attendance: NOBODY }),
      nobodyToAnswer,
    ],
    // personal-token KD-3: only the user connects a server himself.
    [
      'a read run hides a connection card',
      offer({ ...CONNECT_SERVER, attendance: READ_RUN }),
      nobodyToAnswer,
    ],
    [
      'a training tree hides a connection card',
      offer({ ...CONNECT_SERVER, attendance: NOBODY }),
      nobodyToAnswer,
    ],
    ['a human turn offers a connection card', offer(CONNECT_SERVER), offered],
    [
      'a training tree offers a changing MCP tool',
      offer({ ...CHANGING_MCP, attendance: NOBODY }),
      offered,
    ],
    // turn-context KD-4, AC-03.1, Invariant 1: plan mode shows only reading tools, run_code without its card and
    // propose_steps; propose_steps is hidden outside it, an approved order of steps shows everything again.
    [
      'plan mode offers a reading tool',
      offer({ ...READING, planMode: true }),
      offered,
    ],
    [
      'plan mode offers ask_user',
      offer({ ...ASK_USER, planMode: true }),
      offered,
    ],
    [
      'plan mode hides a changing MCP tool',
      offer({ ...CHANGING_MCP, planMode: true }),
      planNotApproved,
    ],
    [
      'plan mode hides a changing tool without a card',
      offer({ ...START_AGENT, planMode: true }),
      planNotApproved,
    ],
    [
      'plan mode offers run_code without its write class',
      offer({ ...RUN_CODE, planMode: true }),
      { kind: 'without_card' },
    ],
    [
      'plan mode offers propose_steps',
      offer({ ...PROPOSE_STEPS, planMode: true }),
      offered,
    ],
    [
      'outside plan mode, approved included, propose_steps is hidden',
      offer(PROPOSE_STEPS),
      { kind: 'hidden', reason: 'not_in_plan_mode' },
    ],
    ...[
      CHANGING_MCP,
      RECORD_WRITE,
      SET_INSTRUCTIONS,
      ASK_USER,
      RUN_CODE,
      MANAGE_SCHEDULE,
    ].map((tool): [string, OfferFacts, ToolOffer] => [
      `the user’s own turn offers ${JSON.stringify(tool)}`,
      offer(tool),
      offered,
    ]),
  ])('%s', (_, given, expected) => {
    expect(toolOffer(given)).toEqual(expected);
  });
});

// turn-context KD-4, FR-03, AC-03.1, AC-03.3, Invariant 1. Catches: a changing call run before the order of steps
// is approved — also of a tool the model was not offered but named; a reading call, run_code's read class or
// propose_steps refused in plan mode; a call refused once plan mode is over.
describe('the call rule of plan mode', () => {
  const refusedNotApproved = expect.objectContaining({
    reason: 'plan_not_approved',
  }) as ReturnType<typeof planRefusal>;
  it.each<
    [string, Parameters<typeof planRefusal>[0], ReturnType<typeof planRefusal>]
  >([
    [
      'refuses a changing MCP call',
      { ...offer({ ...CHANGING_MCP, planMode: true }), needsCard: true },
      refusedNotApproved,
    ],
    [
      'refuses a hidden changing tool the model named anyway',
      { ...offer({ ...START_AGENT, planMode: true }), needsCard: false },
      refusedNotApproved,
    ],
    [
      'refuses the write class of run_code',
      { ...offer({ ...RUN_CODE, planMode: true }), needsCard: true },
      refusedNotApproved,
    ],
    [
      'runs the read class of run_code',
      { ...offer({ ...RUN_CODE, planMode: true }), needsCard: false },
      null,
    ],
    [
      'runs a reading call',
      { ...offer({ ...READING, planMode: true }), needsCard: false },
      null,
    ],
    [
      'runs propose_steps on its card',
      { ...offer({ ...PROPOSE_STEPS, planMode: true }), needsCard: true },
      null,
    ],
    [
      'runs a changing call after the approval and in a subagent step',
      { ...offer(CHANGING_MCP), needsCard: true },
      null,
    ],
  ])('%s', (_, given, expected) => {
    expect(planRefusal(given)).toEqual(expected);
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
