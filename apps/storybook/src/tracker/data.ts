import { http, HttpResponse } from 'msw';

import type {
  Project,
  ProjectView,
  TrackerRun,
  TrackerTaskSummary,
  TrackerTaskView,
} from '@overture-os/contracts';
import {
  fixtureId,
  recordSummary,
  threadSummary,
} from '@overture-os/contracts/testing';

import { ANNA, BORIS } from '../testing/people';

export const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The moment `days` from today at `hour` o'clock of this computer; negative — in the past. */
export const onDay = (days: number, hour = 9): string => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
};

export const TASK_ID = fixtureId(900);

export const ANSWER =
  'No new incidents. Two old ones are closed: the gateway timeout and the double charge.';

export const LONG_ANSWER = [
  '## Checkout errors since yesterday',
  ...Array.from(
    { length: 12 },
    (_, index) =>
      `${index + 1}. The payment gateway answered in ${31 + index} seconds, and the checkout waits for 30.`,
  ),
  'Details are in the [incident log](https://corp.example/incidents).',
].join('\n\n');

const CHAT = {
  id: fixtureId(700),
  title: 'Checkout errors, every morning',
  deleted: false,
} as const;

export const run = (overrides: Partial<TrackerRun> = {}): TrackerRun => ({
  id: fixtureId(910),
  at: onDay(-1),
  conversation: CHAT,
  refusal: null,
  failure: null,
  answer: { seq: 3, text: ANSWER },
  unread: false,
  ...overrides,
});

/** Runs before the last one, in the last seven days and in earlier months, one of each kind of row. */
export const EARLIER_RUNS: TrackerRun[] = [
  run({ id: fixtureId(911), at: onDay(-2), unread: true }),
  run({
    id: fixtureId(912),
    at: onDay(-3),
    conversation: null,
    refusal: 'agent_unavailable',
    answer: null,
  }),
  run({
    id: fixtureId(913),
    at: onDay(-40),
    conversation: { id: null, title: null, deleted: true },
    answer: {
      seq: 3,
      text: 'One new incident: the refunds page returned errors for an hour before the release was rolled back.',
    },
  }),
  run({ id: fixtureId(914), at: onDay(-41), answer: null }),
  run({
    id: fixtureId(915),
    at: onDay(-400),
    failure: 'model_unavailable',
    answer: null,
  }),
];

export const summary = (
  overrides: Partial<TrackerTaskSummary> = {},
): TrackerTaskSummary => ({
  id: TASK_ID,
  title: 'Morning summary of the checkout errors',
  state: 'scheduled',
  when: {
    rule: { kind: 'weekdays', days: [1, 2, 3, 4, 5], time: '09:00' },
    timeZone: TIME_ZONE,
    endDate: null,
  },
  nextRunAt: onDay(1),
  paused: false,
  agent: null,
  conversation: { ...CHAT, own: true },
  unread: false,
  lastRefusal: null,
  ...overrides,
});

export const task = (
  overrides: Partial<TrackerTaskView> = {},
): TrackerTaskView => ({
  ...summary(),
  instruction: 'Sum up the errors of the checkout since yesterday.',
  newChatPerRun: false,
  access: 'read',
  lastRun: run(),
  ...overrides,
});

/** One task per state, as the list shows them. */
export const TASKS: TrackerTaskSummary[] = [
  summary({ unread: true }),
  summary({
    id: fixtureId(901),
    title: 'Close stale tickets of the payments board',
    state: 'waiting_for_you',
    agent: { id: fixtureId(30), kind: 'agent', name: 'Ticket triage' },
    nextRunAt: null,
  }),
  summary({
    id: fixtureId(902),
    title: 'Collect the release notes of the week',
    state: 'in_progress',
    when: null,
    nextRunAt: null,
  }),
  summary({
    id: fixtureId(903),
    title: 'Watch the error budget of every service',
    state: 'failed',
    when: {
      rule: { kind: 'every_hours', hours: 3 },
      timeZone: TIME_ZONE,
      endDate: null,
    },
    nextRunAt: null,
    lastRefusal: 'model_unavailable',
  }),
  summary({
    id: fixtureId(904),
    title: 'Draft the weekly report for the whole reliability team',
    state: 'paused',
    paused: true,
    when: {
      rule: { kind: 'weekdays', days: [5], time: '16:00' },
      timeZone: TIME_ZONE,
      endDate: null,
    },
    nextRunAt: null,
  }),
  summary({
    id: fixtureId(905),
    title: 'Summarise yesterday’s alerts',
    when: {
      rule: { kind: 'daily', time: '08:30' },
      timeZone: TIME_ZONE,
      endDate: null,
    },
    nextRunAt: onDay(2, 8),
  }),
  summary({
    id: fixtureId(906),
    title: 'Compare the two billing exports',
    state: 'done',
    when: null,
    nextRunAt: null,
  }),
  summary({
    id: fixtureId(907),
    title: 'Remind about the audit documents',
    state: 'not_scheduled',
    when: {
      rule: { kind: 'once', date: '2026-10-01', time: '10:00' },
      timeZone: TIME_ZONE,
      endDate: null,
    },
    nextRunAt: null,
  }),
];

/** The agents the task form offers. */
export const agentsHandler = http.get('/api/library', () =>
  HttpResponse.json([
    recordSummary({ id: fixtureId(30), name: 'Ticket triage' }),
    recordSummary({ id: fixtureId(31), name: 'Log review' }),
  ]),
);

export const nextRunHandler = http.post('/api/tracker/tasks/next-run', () =>
  HttpResponse.json({ nextRunAt: onDay(1) }),
);

/** One task with its runs. */
export const taskHandlers = (
  view: TrackerTaskView = task(),
  earlier: TrackerRun[] = EARLIER_RUNS,
) => [
  http.get('/api/tracker/tasks/:id/runs', () =>
    HttpResponse.json({ runs: earlier, nextCursor: null }),
  ),
  http.get('/api/tracker/tasks/:id', () => HttpResponse.json(view)),
  nextRunHandler,
  agentsHandler,
];

export const taskListHandler = (tasks: TrackerTaskSummary[] = TASKS) =>
  http.get('/api/tracker/tasks', ({ request }) => {
    const q = new URL(request.url).searchParams.get('q')?.toLowerCase() ?? '';
    return HttpResponse.json(
      tasks.filter(({ title }) => title.toLowerCase().includes(q)),
    );
  });

export const PROJECTS: Project[] = [
  { id: fixtureId(500), name: 'Checkout reliability', owner: ANNA },
  { id: fixtureId(501), name: 'Quarterly audit', owner: BORIS },
  {
    id: fixtureId(502),
    name: 'Move of the billing service to the new cluster, with the notes of every dry run',
    owner: ANNA,
  },
];

const thread = (
  n: number,
  title: string,
  days: number,
  state: ProjectView['threads'][number]['state'] = null,
): ProjectView['threads'][number] => ({
  ...threadSummary({
    id: fixtureId(n),
    title,
    updatedAt: onDay(days, 8),
  }),
  state,
  stateAt: state === null ? null : onDay(days, 8),
  answered: true,
  titleSetByHand: false,
  projectId: fixtureId(500),
});

/** The viewer's own project, shared with a colleague; `shares` left out — a colleague's one. */
export const PROJECT_VIEW: ProjectView = {
  ...PROJECTS[0]!,
  preferences: {},
  threads: [
    thread(601, 'Reconciliation of the accounts', 0, 'waiting_for_you'),
    thread(602, 'Gateway timeouts of last night', -1, 'new_answer'),
    thread(603, 'Retry policy of the payment client', -5),
  ],
  documents: [
    {
      kind: 'document',
      id: 1,
      title: 'Incident review: double charges',
      description: 'What happened, why, and what we changed',
      report: false,
      updatedAt: onDay(-2),
      owner: ANNA,
      access: 'owner',
      threadId: null,
    },
    {
      kind: 'document',
      id: 2,
      title: 'Error budget of the checkout',
      description: '',
      report: true,
      updatedAt: onDay(-12),
      owner: BORIS,
      access: 'view',
    },
  ],
  shares: {
    everyone: null,
    roles: [],
    users: [{ ...BORIS, level: 'view' }],
  },
};

export const COLLEAGUE_PROJECT: ProjectView = {
  ...PROJECTS[1]!,
  preferences: {},
  threads: [thread(604, 'Which access reviews are late', -3)],
  documents: [],
};

export const MANY_THREADS: ProjectView['threads'] = Array.from(
  { length: 24 },
  (_, index) => thread(620 + index, `Dry run ${24 - index}`, -index - 1),
);
