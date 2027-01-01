import { http, HttpResponse } from 'msw';

import { appPath, fileContentUrl } from '@overture-os/client';
import type {
  AppStoreRecord,
  ArchiveResponse,
  Document,
  FileItem,
  LibraryChoices,
  McpConnection,
  MemoryRecordView,
  MyModels,
  Project,
  ProjectView,
  RecordDetail,
  RecordSummary,
  SpaceItem,
  SpendResponse,
  ThreadListItem,
  ThreadListResponse,
  TrackerRun,
  TrackerTaskSummary,
  TrackerTaskView,
} from '@overture-os/contracts';
import {
  agentContent,
  currentUser,
  deepAgentContent,
  fixtureId,
  PLAIN_MY_MODEL,
  recordSummary,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';

import { recordDetail } from '@/test/fixtures';
import { MODEL, signedIn, uses, usesAfter } from '../handlers';
import { row } from '../testing/conversation-list';
import {
  comment,
  commentsHandler,
  documentHandler,
  ownerDocument,
} from '../testing/documents';
import { hoursAgo, onDay, TIME_ZONE } from '../testing/hours-ago';
import { ANNA, BORIS } from '../testing/people';

/*
 * One day of Fernhill Cycles, a made-up maker of bicycles with its own web shop. Anna Smith runs its operations; the
 * same people, chats, projects, agents and tasks stand on every screen.
 */

// People

export const CLARA = { id: fixtureId(3), name: 'Clara Young' };
export const DAVID = { id: fixtureId(4), name: 'David Brook' };
export const ELENA = { id: fixtureId(5), name: 'Elena Marsh' };
export const FELIX = { id: fixtureId(6), name: 'Felix Grant' };

export const ASSISTANT = {
  threadId: currentUser().assistant.threadId,
  name: 'Olive',
};

// Projects

export const TRAIL: Project = {
  id: fixtureId(501),
  name: 'Trail 3 returns',
  owner: ANNA,
};

const PROJECTS: Project[] = [
  TRAIL,
  { id: fixtureId(502), name: 'Move to the new warehouse', owner: DAVID },
  { id: fixtureId(503), name: 'Supplier contracts', owner: ANNA },
  { id: fixtureId(504), name: 'Yearly stock count', owner: CLARA },
];

// Conversations

const SUPPLIERS = 'suppliers';

const chat = (
  n: number,
  title: string,
  hours: number,
  more: Partial<ThreadListItem> = {},
) =>
  row(fixtureId(n), title, hours, {
    answered: true,
    stateAt: more.state ? hoursAgo(hours) : null,
    ...more,
  });

export const RETURNS_CHAT = chat(1101, 'Why Trail 3 returns doubled', 0.2, {
  projectId: TRAIL.id,
  forkCount: 1,
});

export const SUPPLIER_CHAT = chat(
  1102,
  'Letter to Ostrand Wheels about the rims',
  0.6,
  { state: 'waiting_for_you', sectionId: SUPPLIERS },
);

export const FORECAST_CHAT = chat(
  1103,
  'Stock forecast for the next quarter',
  0.1,
  { state: 'working' },
);

export const COUNT_CHAT = chat(1104, 'Plan of the yearly stock count', 1.5, {
  state: 'waiting_for_you',
});

const REPORT_CHAT = chat(1105, 'Weekly operations report', 3, {
  state: 'new_answer',
});

export const MORNING_CHAT = chat(
  1106,
  'Returns of the last day, every morning',
  4,
  {
    state: 'new_answer',
    pinned: true,
  },
);

const PRICE_LIST_CHAT = chat(1107, 'Import of the carrier price list', 6, {
  state: 'failed',
});

const SIZE_CHART_CHAT = chat(1108, 'New text of the size chart', 21, {
  projectId: TRAIL.id,
  state: 'new_answer',
});

const REFUNDS_CHAT = chat(1109, 'What the refunds cost this month', 28, {
  projectId: TRAIL.id,
});

export const CONTRACT_CHAT = chat(
  1110,
  'Terms of the next contract with Ostrand Wheels',
  50,
  { sectionId: SUPPLIERS },
);

/** The conversations outside the pinned ones, the sections and the projects. */
const DATED_CHATS = [
  FORECAST_CHAT,
  COUNT_CHAT,
  REPORT_CHAT,
  PRICE_LIST_CHAT,
  chat(1111, 'Agenda of the Monday meeting', 8),
  chat(1112, 'Reply to a customer about a late order', 26),
  chat(1113, 'Compare the offers of two carriers', 30),
  chat(1114, 'Who approves purchases over 5,000', 24 * 3),
  chat(1115, 'Translate the assembly guide into German', 24 * 5),
  chat(1116, 'Vacation calendar of the warehouse', 24 * 9),
  chat(1117, 'Questions about the new expense policy', 24 * 16),
  chat(1118, 'Packaging that survives a drop', 24 * 40),
];

const ATTENTION = [
  SUPPLIER_CHAT,
  COUNT_CHAT,
  REPORT_CHAT,
  MORNING_CHAT,
  SIZE_CHART_CHAT,
  PRICE_LIST_CHAT,
];

const CONVERSATIONS: ThreadListResponse = {
  ...threadList(DATED_CHATS),
  pinned: [MORNING_CHAT],
  sections: [
    {
      id: SUPPLIERS,
      name: 'Suppliers',
      threads: [SUPPLIER_CHAT, CONTRACT_CHAT],
    },
  ],
};

/** The notification centre: what waits for Anna, over every place of the list. */
const NOTIFICATIONS: ThreadListResponse = {
  threads: ATTENTION,
  pinned: null,
  sections: null,
  nextCursor: null,
  counts: { waitingForYou: 2, newAnswer: 3, failed: 1 },
  assistant: 'new_answer',
};

const ARCHIVE: ArchiveResponse = {
  threads: [
    'Choice of the new warehouse',
    'Autumn sale: prices and stock',
    'Recall of the City 2 brake levers',
    'Interview questions for the shift lead',
    'Budget of the packing line',
    'Trade fair: list of things to bring',
    'Insurance claim for the water damage',
    'Survey of the shop customers',
    'Contract with the cleaning company',
  ].map((title, index) =>
    threadSummary({
      id: fixtureId(1201 + index),
      title,
      updatedAt: hoursAgo(24 * (12 + index * 9)),
      archivedAt: hoursAgo(24 * (4 + index * 9)),
    }),
  ),
  nextCursor: null,
};

// Documents, files and the app

const REVIEW_TEXT = `## Short answer

Returns of the Trail 3 grew from 41 to 86 in a month, and 52 of the 86 say "too small". The bikes are as ordered: the size chart in the shop still describes the old frame, which is 2 cm longer.

## What the numbers say

| Reason | Last month | This month |
| --- | --- | --- |
| Too small | 9 | 52 |
| Damaged on the way | 13 | 14 |
| Changed their mind | 12 | 14 |
| Too big | 7 | 6 |

Sizes M and L give 63 of the 86 returns. A return costs us 38 on average, so the wrong chart cost about 1,600 this month.

## What to do

1. Replace the size chart in the shop today.
2. Write to the 118 customers who wait for a Trail 3 and offer another size.
3. Ask Ostrand Wheels to send a drawing with every change of a frame.

> "I am 178 and took an L as your chart says. My knees hit the bars." — a customer from the help desk

The orders are in [the export](https://orders.fernhill.example/exports/trail-3), the letters in [the help desk](https://help.fernhill.example/views/trail-3).`;

export const REVIEW = ownerDocument({
  id: 41,
  title: 'Why Trail 3 returns doubled',
  description: 'The cause, the numbers and three things to do',
  text: REVIEW_TEXT,
  version: 2,
  updatedAt: hoursAgo(0.4),
  threadId: RETURNS_CHAT.id,
});

const REVIEW_COMMENTS = [
  comment({
    id: fixtureId(4101),
    author: DAVID,
    quote: '2 cm longer',
    before: 'the old frame, which is ',
    after: '.',
    position: 210,
    text: 'I measured three frames in the warehouse: 2.1 cm on an L.',
    createdAt: hoursAgo(0.35),
    replies: [
      {
        id: fixtureId(4102),
        author: ANNA,
        text: 'Thank you, that settles it.',
        createdAt: hoursAgo(0.3),
        canDelete: true,
      },
    ],
  }),
  comment({
    id: fixtureId(4103),
    author: BORIS,
    quote: 'the 118 customers who wait for a Trail 3',
    before: 'Write to ',
    after: ' and offer another size.',
    position: 900,
    text: 'Support can send this today, I need the text by four.',
    createdAt: hoursAgo(0.25),
  }),
];

const RETURNS_CSV = `week,size,reason,returns
1,M,too small,5
1,L,too small,3
1,S,changed mind,2
2,M,too small,8
2,L,too small,6
2,XL,damaged,3
3,M,too small,9
3,L,too small,8
3,S,changed mind,4
4,M,too small,7
4,L,too small,6
4,XL,damaged,4`;

export const RETURNS_FILE = {
  id: fixtureId(601),
  name: 'trail-3-returns.csv',
  mediaType: 'text/csv',
  kind: 'text',
  size: 18_400,
} as const;

export const CHART_FILE = {
  id: fixtureId(602),
  name: 'returns-by-week.svg',
  mediaType: 'image/svg+xml',
  kind: 'image',
  size: 3100,
} as const;

const OFFER_FILE = {
  id: fixtureId(603),
  name: 'ostrand-wheels-offer.pdf',
  mediaType: 'application/pdf',
  kind: 'pdf',
  size: 412_000,
} as const;

const WEEKS = [10, 11, 9, 11, 14, 21, 26, 25];

const CHART = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320" viewBox="0 0 640 320" font-family="system-ui" font-size="14"><rect width="640" height="320" fill="#f7f8fa"/><text x="40" y="36" font-size="18" fill="#2b3440">Trail 3 returns by week</text>${WEEKS.map(
  (count, index) =>
    `<rect x="${44 + index * 72}" y="${280 - count * 8}" width="48" height="${count * 8}" rx="3" fill="${index < 4 ? '#a9b8c8' : '#3b6ea8'}"/><text x="${68 + index * 72}" y="${272 - count * 8}" text-anchor="middle" fill="#2b3440">${count}</text><text x="${68 + index * 72}" y="302" text-anchor="middle" fill="#5b6672">${index < 4 ? `Last ${index + 1}` : `This ${index - 3}`}</text>`,
).join('')}</svg>`;

const FILE_ITEM: FileItem = {
  ...RETURNS_FILE,
  createdAt: hoursAgo(0.5),
  owner: ANNA,
  access: 'owner',
  threadId: RETURNS_CHAT.id,
};

const RETURNS_APP = recordSummary({
  id: fixtureId(701),
  kind: 'app',
  name: 'Returns desk',
  description: 'Returns of the week by reason, and the ones to call back',
  version: 4,
  updatedAt: hoursAgo(27),
  canShare: true,
});

export const RETURNS_APP_PATH = appPath(RETURNS_APP.id);

const APP_PROGRAM = [
  'root = App("Returns desk", [model, count, chart, list, add, ask])',
  '$model = null',
  'model = Select("Model", $model, null, false, ["Trail 3", "City 2"])',
  'returns = Query("returnsByWeek", {model: $model}, {total: "0", small: "0", cost: "0", points: []})',
  'count = Metrics([{label: "Returns this month", value: returns.total}, {label: "Too small", value: returns.small, status: "warning"}, {label: "Cost of returns", value: returns.cost}])',
  'chart = Chart("Returns by week", "bar", null, ["Last month", "This month"], returns.points)',
  'calls = Query("store_list", {collection: "calls"}, [])',
  'close = Mutation("store_update", {collection: "calls", data: {done: true}})',
  'list = RecordList("calls", calls, ["customer", "note"], "done", [{label: "Called", action: Action([@Run(close)])}])',
  '$customer = ""',
  'save = Mutation("store_create", {collection: "calls", data: {customer: $customer}})',
  'add = Form([TextField("Order and customer", $customer, "Order 20418, Mr Hale")], Button("Add", Action([@Run(save), @Run(calls)])), "Call back")',
  'ask = Button("Write a letter to these customers", Action([@ToAssistant("Write a letter to the customers on the list", {model: "Trail 3"})]))',
].join('\n');

const CALLS: AppStoreRecord[] = [
  ['Order 20418, Mr Hale', 'Wants a size S instead of the refund', false],
  ['Order 20377, Ms Oduya', 'The box came open, asks who pays', false],
  ['Order 20351, Mr Lind', 'Agreed to an exchange', true],
].map(([customer, note, done], index) => ({
  id: `call-${index + 1}`,
  createdAt: hoursAgo(20 + index),
  updatedAt: hoursAgo(5 + index),
  customer,
  note,
  done,
}));

const appRoute = `/api/apps/${RETURNS_APP.id}`;

const appHandlers = [
  http.get(`${appRoute}/consent`, () => HttpResponse.json({ consented: true })),
  http.get(`${appRoute}/collections/calls`, () => HttpResponse.json(CALLS)),
  http.post(`${appRoute}/code/returnsByWeek`, () =>
    HttpResponse.json({
      value: {
        total: '86',
        small: '52',
        cost: '3,268',
        points: [1, 2, 3, 4].map((week) => ({
          label: `Week ${week}`,
          values: [WEEKS[week - 1], WEEKS[week + 3]],
        })),
      },
    }),
  ),
];

const spaceFile = (
  {
    id,
    name,
    mediaType,
    kind,
    size,
  }: Omit<FileItem, 'createdAt' | 'owner' | 'access' | 'threadId'>,
  hours: number,
) =>
  ({
    kind: 'file',
    id,
    title: name,
    fileKind: kind,
    mediaType,
    size,
    updatedAt: hoursAgo(hours),
  }) as const;

const spaceDocument = (
  id: number,
  title: string,
  description: string,
  hours: number,
  report = false,
) =>
  ({
    kind: 'document',
    id,
    title,
    description,
    report,
    updatedAt: hoursAgo(hours),
  }) as const;

const REVIEW_ITEM = {
  ...spaceDocument(REVIEW.id, REVIEW.title, REVIEW.description, 0.4),
  owner: ANNA,
  access: 'owner',
  threadId: RETURNS_CHAT.id,
} as const;

const SPACE: Record<'mine' | 'shared', SpaceItem[]> = {
  mine: [
    REVIEW_ITEM,
    {
      ...spaceFile(CHART_FILE, 0.5),
      owner: ANNA,
      access: 'owner',
      threadId: RETURNS_CHAT.id,
    },
    {
      ...spaceFile(RETURNS_FILE, 0.5),
      owner: ANNA,
      access: 'owner',
      threadId: RETURNS_CHAT.id,
    },
    {
      kind: 'app',
      id: RETURNS_APP.id,
      title: RETURNS_APP.name,
      description: RETURNS_APP.description,
      updatedAt: RETURNS_APP.updatedAt,
      owner: ANNA,
      access: 'owner',
    },
    {
      ...spaceDocument(
        42,
        'Weekly operations report',
        'Orders, deliveries, stock and what to decide on Monday',
        3,
        true,
      ),
      owner: ANNA,
      access: 'owner',
      threadId: REPORT_CHAT.id,
    },
    {
      ...spaceFile(OFFER_FILE, 52),
      owner: ANNA,
      access: 'owner',
      threadId: CONTRACT_CHAT.id,
    },
  ],
  shared: [
    {
      ...spaceDocument(
        43,
        'Plan of the warehouse move',
        'Who does what in each of the four weekends',
        22,
      ),
      owner: DAVID,
      access: 'edit',
    },
    {
      ...spaceDocument(
        44,
        'How we answer a customer',
        'The tone, the promises we make and the ones we do not',
        24 * 6,
      ),
      owner: BORIS,
      access: 'comment',
    },
    {
      kind: 'app',
      id: fixtureId(702),
      title: 'Spare parts finder',
      description: 'The part number by the bike and the year',
      updatedAt: hoursAgo(24 * 8),
      owner: DAVID,
      access: 'view',
    },
  ],
};

// Library

const SERVERS = ['orders', 'helpdesk', 'warehouse', 'wiki', 'mail'];

export const RETURNS_AGENT = recordSummary({
  id: fixtureId(301),
  name: 'Returns analyst',
  description: 'Finds why customers send a model back, with numbers and quotes',
  version: 6,
  updatedAt: hoursAgo(27),
  offerInChat: true,
  canShare: true,
  audience: {
    roles: [{ id: fixtureId(102), name: 'Support', member: false }],
  },
});

export const LETTER_SKILL = recordSummary({
  id: fixtureId(302),
  kind: 'skill',
  name: 'Letter to a supplier',
  description: 'When you write to a supplier about quality, terms or a delay',
  version: 3,
  updatedAt: hoursAgo(52),
  offerInChat: true,
  canShare: true,
});

export const MARKET_AGENT = recordSummary({
  id: fixtureId(303),
  kind: 'deep_agent',
  name: 'Carrier research',
  description: 'Compares carriers by price, damage and the days on the way',
  version: 2,
  updatedAt: hoursAgo(24 * 6),
  canShare: true,
});

const colleagues = { mine: false, canEdit: false, canDelete: false };

export const REPLY_AGENT = recordSummary({
  ...colleagues,
  id: fixtureId(304),
  name: 'Customer reply',
  description: 'Drafts an answer to a letter from the help desk in our tone',
  author: BORIS,
  version: 11,
  updatedAt: hoursAgo(46),
  offerInChat: true,
});

const SUPPORT_PLUGIN = { id: fixtureId(310), name: 'support-desk', key: null };

const TICKET_AGENT = recordSummary({
  ...colleagues,
  id: fixtureId(305),
  name: 'support-desk:Ticket sorter',
  description:
    'Puts new letters into the right queue and marks the urgent ones',
  author: BORIS,
  plugin: SUPPORT_PLUGIN,
  offerInChat: true,
});

const LIBRARY: RecordSummary[] = [
  RETURNS_AGENT,
  LETTER_SKILL,
  MARKET_AGENT,
  RETURNS_APP,
  recordSummary({
    id: fixtureId(306),
    kind: 'skill',
    name: 'Weekly report layout',
    description: 'When you write the operations report for the Monday meeting',
    updatedAt: hoursAgo(24 * 12),
  }),
  REPLY_AGENT,
  recordSummary({
    ...colleagues,
    id: fixtureId(307),
    name: 'Stock keeper',
    description: 'Says what is in stock, what is on its way and what to order',
    author: DAVID,
    offerInChat: true,
  }),
  recordSummary({
    ...colleagues,
    id: fixtureId(308),
    kind: 'skill',
    name: 'Expense rules',
    description: 'When someone asks what the company pays for',
    author: CLARA,
    offerInChat: true,
  }),
  recordSummary({
    ...colleagues,
    id: SUPPORT_PLUGIN.id,
    kind: 'plugin',
    name: SUPPORT_PLUGIN.name,
    description: 'What the support team uses every day',
    author: BORIS,
    version: 5,
    enabled: true,
    composition: {
      records: [
        {
          id: TICKET_AGENT.id,
          kind: 'agent',
          name: 'Ticket sorter',
          draft: null,
        },
      ],
      servers: [{ name: 'helpdesk', records: ['Ticket sorter'] }],
      versions: null,
    },
  }),
  TICKET_AGENT,
  recordSummary({
    ...colleagues,
    id: fixtureId(309),
    name: 'Meeting notes',
    description: 'Turns the notes of a meeting into decisions and tasks',
    author: null,
    offerInChat: true,
  }),
];

const RECORDS: RecordDetail[] = [
  recordDetail({
    ...RETURNS_AGENT,
    content: agentContent({
      prompt: `You find out why customers send a bicycle back.

1. Read the returns of the model for this month and the month before.
2. Group them by reason and size, and name the group that grew.
3. Read ten letters of that group in the help desk and quote two of them.
4. Check the wiki for a change of the model in the same weeks.
5. Answer with the cause first, then a table, then at most three things to do.

Never guess a number. When the data does not show the cause, say what is missing.`,
      servers: ['orders', 'helpdesk', 'wiki'],
      maxTurns: 25,
    }),
  }),
  recordDetail({
    ...LETTER_SKILL,
    content: {
      text: `1. Start with the fact: the order, the date and what is wrong.
2. Say what it cost us, in one number.
3. Ask for one thing and name the day you need it by.
4. Thank them for something true.

Keep it under 150 words. No threats: the terms of the contract are for Clara to mention.`,
      parts: [
        {
          name: 'Who to write to',
          description: 'When you do not know the address',
          text: 'Quality goes to the quality manager, terms and prices to the account manager.',
        },
      ],
      scripts: [],
    },
  }),
  recordDetail({
    ...MARKET_AGENT,
    content: deepAgentContent({
      prompt:
        'Compare the carriers for the question you are given and recommend one.',
      servers: ['wiki', 'orders'],
      subagents: [
        {
          name: 'Price reader',
          description: 'Reads the price list of one carrier',
          prompt: 'List the prices by weight and zone, with every surcharge.',
          servers: ['wiki'],
          model: MODEL,
          maxTurns: 15,
          maxRuns: 4,
        },
        {
          name: 'Damage counter',
          description: 'Counts the boxes that came broken',
          prompt: 'Count the damaged deliveries of each carrier in the orders.',
          servers: ['orders'],
          model: MODEL,
          maxTurns: 20,
          maxRuns: 2,
        },
      ],
      finalSubagent: null,
    }),
  }),
  recordDetail({
    ...REPLY_AGENT,
    content: agentContent({
      prompt:
        'Draft an answer to the letter you are given. Be warm and short, promise only what the return policy allows, and leave the sending to a person.',
      servers: ['helpdesk', 'orders'],
    }),
  }),
  recordDetail({
    ...RETURNS_APP,
    content: { program: APP_PROGRAM, functions: [], actions: [] },
  }),
];

// Tasks

const MONDAY = 1;
const FRIDAY = 5;

/** The next `weekday` after today at `hour` o'clock. */
const nextWeekday = (weekday: number, hour: number) =>
  onDay(((weekday - new Date().getDay() + 6) % 7) + 1, hour);

const when = (
  rule: NonNullable<TrackerTaskSummary['when']>['rule'],
): TrackerTaskSummary['when'] => ({ rule, timeZone: TIME_ZONE, endDate: null });

const task = (
  n: number,
  title: string,
  state: TrackerTaskSummary['state'],
  more: Partial<TrackerTaskSummary> = {},
): TrackerTaskSummary => ({
  id: fixtureId(n),
  title,
  state,
  when: null,
  nextRunAt: null,
  paused: false,
  agent: null,
  conversation: null,
  unread: false,
  lastRefusal: null,
  ...more,
});

const ownChat = ({ id, title }: ThreadListItem) => ({
  id,
  title: title ?? '',
  deleted: false as const,
});

const chip = ({ id, name }: RecordSummary) => ({
  id,
  kind: 'agent' as const,
  name,
});

const morning = when({ kind: 'daily', time: '08:00' });

export const MORNING_TASK = task(
  901,
  'Returns of the last day, every morning',
  'scheduled',
  {
    when: morning,
    nextRunAt: onDay(1, 8),
    agent: chip(RETURNS_AGENT),
    conversation: { ...ownChat(MORNING_CHAT), own: true },
    unread: true,
  },
);

export const MONDAY_TASK = task(
  902,
  'Trail 3 returns, summary for Monday',
  'scheduled',
  {
    when: when({ kind: 'weekdays', days: [MONDAY], time: '09:00' }),
    nextRunAt: nextWeekday(MONDAY, 9),
    conversation: { ...ownChat(RETURNS_CHAT), own: false },
  },
);

const TASKS: TrackerTaskSummary[] = [
  MONDAY_TASK,
  MORNING_TASK,
  task(903, 'Plan of the yearly stock count', 'waiting_for_you', {
    conversation: { ...ownChat(COUNT_CHAT), own: true },
  }),
  task(904, 'Late deliveries of the northern route', 'in_progress', {
    when: when({ kind: 'every_hours', hours: 3 }),
    agent: { id: fixtureId(307), kind: 'agent', name: 'Stock keeper' },
  }),
  task(905, 'Weekly operations report', 'scheduled', {
    when: when({ kind: 'weekdays', days: [FRIDAY], time: '15:00' }),
    nextRunAt: nextWeekday(FRIDAY, 15),
    conversation: { ...ownChat(REPORT_CHAT), own: true },
  }),
  task(906, 'Import of the carrier price list', 'failed', {
    when: when({ kind: 'daily', time: '07:00' }),
    conversation: { ...ownChat(PRICE_LIST_CHAT), own: true },
    lastRefusal: 'model_unavailable',
  }),
  task(907, 'Unpaid invoices older than 30 days', 'scheduled', {
    when: when({ kind: 'daily', time: '10:00' }),
    nextRunAt: onDay(1, 10),
  }),
  task(908, 'New reviews of the City 2', 'paused', {
    when: when({ kind: 'daily', time: '18:00' }),
    paused: true,
  }),
  task(909, 'Find a printer for the assembly guides', 'done'),
];

const run = (
  n: number,
  days: number,
  text: string,
  more: Partial<TrackerRun> = {},
): TrackerRun => ({
  id: fixtureId(n),
  at: onDay(days, 8),
  conversation: ownChat(MORNING_CHAT),
  refusal: null,
  failure: null,
  answer: { seq: 2, text },
  unread: false,
  ...more,
});

const MORNING_VIEW: TrackerTaskView = {
  ...MORNING_TASK,
  instruction:
    'Read the returns of the last day. Say how many there were, name the reasons that grew, and quote one letter for each. If nothing changed, one line is enough.',
  newChatPerRun: false,
  access: 'read',
  lastRun: run(
    921,
    0,
    `**7 returns yesterday**, 2 more than the day before.

- 5 are the Trail 3 in sizes M and L, all "too small".
- 1 box came with a broken corner, order 20431.
- 1 customer changed their mind.

> "The L fits my son, not me." — order 20426

The size chart in the shop has not been replaced yet.`,
    { at: hoursAgo(4), unread: true },
  ),
};

const MORNING_RUNS: TrackerRun[] = [
  run(922, -1, '5 returns, 4 of them the Trail 3. Nothing else changed.'),
  run(923, -2, '8 returns. The reason "too small" grew for the third day.'),
  run(924, -3, '4 returns, no reason grew.'),
  run(925, -6, '', { answer: null, failure: 'model_unavailable' }),
  run(926, -7, '3 returns, no reason grew.'),
];

const PROJECT_VIEW: ProjectView = {
  ...TRAIL,
  preferences: {},
  threads: [RETURNS_CHAT, SIZE_CHART_CHAT, REFUNDS_CHAT],
  documents: [
    REVIEW_ITEM,
    {
      ...spaceDocument(
        45,
        'Letter to the customers who wait for a Trail 3',
        'Draft for the help desk, 118 addresses',
        20,
      ),
      owner: BORIS,
      access: 'edit',
    },
    {
      ...spaceDocument(
        46,
        'Measurements of the new frame',
        'Three frames of each size, measured in the warehouse',
        25,
        true,
      ),
      owner: DAVID,
      access: 'view',
    },
  ],
  shares: {
    everyone: null,
    roles: [],
    users: [
      { ...BORIS, level: 'edit' },
      { ...DAVID, level: 'comment' },
    ],
  },
};

// Account

const connected = (server: string, tasks: string[] = []): McpConnection => ({
  server,
  url: `https://${server}.fernhill.example/mcp`,
  mode: 'oauth',
  status: 'connected',
  expiresAt: null,
  tasks,
});

const CONNECTIONS: McpConnection[] = [
  connected('helpdesk', [MORNING_TASK.title]),
  connected('mail'),
  {
    server: 'wiki',
    url: 'https://wiki.fernhill.example/mcp',
    mode: 'token',
    status: 'needs_auth',
  },
];

const MEMORY: MemoryRecordView[] = [
  [
    'How Anna reads a report',
    'The answer first, then a table. No more than three things to do.',
  ],
  [
    'Who decides about suppliers',
    'Anna decides about quality, Clara about prices and terms.',
  ],
  ['The working week', 'Anna is in the warehouse on Wednesdays until noon.'],
].map(([description, text], index) => ({
  id: fixtureId(801 + index),
  description: description!,
  text: text!,
  deleted: false,
  updatedAt: hoursAgo(30 * (index + 1)),
}));

const MONTH = new Date().toISOString().slice(0, 7);

const MODELS: MyModels = {
  month: MONTH,
  models: [
    {
      ...PLAIN_MY_MODEL,
      model: MODEL,
      name: 'Claude Haiku 4.5',
      description: 'Fast, for everyday work',
      main: true,
      unavailableReason: null,
      spentUsd: 6.4,
      quotaUsd: null,
      remainingUsd: null,
      exhausted: false,
    },
    {
      ...PLAIN_MY_MODEL,
      model: 'anthropic/claude-sonnet-4-5',
      name: 'Claude Sonnet 4.5',
      description: 'For long documents and hard questions',
      reasoningLevels: ['low', 'medium', 'high'],
      unavailableReason: null,
      spentUsd: 11.85,
      quotaUsd: 25,
      remainingUsd: 13.15,
      exhausted: false,
    },
  ],
  startModel: MODEL,
};

// Answers

const byId =
  <T extends { id: string | number }>(items: T[]) =>
  ({ params }: { params: Record<string, unknown> }) => {
    const found = items.find(({ id }) => String(id) === params['id']);
    return found === undefined
      ? new HttpResponse(null, { status: 404 })
      : HttpResponse.json(found);
  };

const DOCUMENTS: Document[] = [REVIEW];

/** What the server of the company answers to Anna on any screen. */
const companyHandlers = [
  signedIn({ email: 'anna@fernhill.example', assistant: ASSISTANT }),
  http.get('/api/threads', ({ request }) =>
    HttpResponse.json(
      new URL(request.url).searchParams.get('filter') === 'attention'
        ? NOTIFICATIONS
        : CONVERSATIONS,
    ),
  ),
  http.get('/api/archive', () => HttpResponse.json(ARCHIVE)),
  http.get('/api/projects', () => HttpResponse.json({ projects: PROJECTS })),
  http.get('/api/projects/:id', byId([PROJECT_VIEW])),
  http.get('/api/library', () => HttpResponse.json(LIBRARY)),
  http.get('/api/library/choices', () =>
    HttpResponse.json({
      servers: SERVERS,
      defaultModel: MODEL,
      defaultMaxTurns: 20,
    } satisfies LibraryChoices),
  ),
  http.get('/api/library/:id', byId(RECORDS)),
  http.get('/api/tracker/tasks', () => HttpResponse.json(TASKS)),
  http.get('/api/tracker/tasks/:id/runs', () =>
    HttpResponse.json({ runs: MORNING_RUNS, nextCursor: null }),
  ),
  http.get(
    '/api/tracker/tasks/:id',
    byId([
      MORNING_VIEW,
      {
        ...MONDAY_TASK,
        instruction: 'Repeat the summary of the Trail 3 returns for last week.',
        newChatPerRun: false,
        access: 'read',
        lastRun: null,
      },
    ]),
  ),
  http.get('/api/space', ({ request }) => {
    const { searchParams } = new URL(request.url);

    const items =
      SPACE[searchParams.get('group') === 'mine' ? 'mine' : 'shared'];

    return HttpResponse.json({ items, total: items.length, nextCursor: null });
  }),
  ...DOCUMENTS.map(documentHandler),
  commentsHandler(REVIEW_COMMENTS),
  http.get(
    fileContentUrl(RETURNS_FILE.id),
    () => new HttpResponse(RETURNS_CSV),
  ),
  http.get(
    fileContentUrl(CHART_FILE.id),
    () =>
      new HttpResponse(CHART, { headers: { 'Content-Type': 'image/svg+xml' } }),
  ),
  http.get('/api/files/:id', byId([FILE_ITEM])),
  ...appHandlers,
  http.get('/api/mcp/connections', () => HttpResponse.json(CONNECTIONS)),
  http.get('/api/memory', () => HttpResponse.json({ records: MEMORY })),
  http.get('/api/access/models', () => HttpResponse.json(MODELS)),
  http.get('/api/spend', () =>
    HttpResponse.json({ month: MONTH, costUsd: 18.25 } satisfies SpendResponse),
  ),
];

/** A screen of the company, with `handlers` answering first. */
export const inCompany = (...handlers: Parameters<typeof uses>) =>
  uses(...handlers, ...companyHandlers);

/** `inCompany` for a screen that needs `setUp` before it. */
export const inCompanyAfter = (
  setUp: () => void,
  ...handlers: Parameters<typeof uses>
) => usesAfter(setUp, ...handlers, ...companyHandlers);
