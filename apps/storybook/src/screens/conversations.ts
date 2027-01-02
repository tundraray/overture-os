import { http, HttpResponse } from 'msw';

import {
  activityPath,
  AGENTS_QUESTION_CONFIRMATION,
  ASK_USER_TOOL,
  documentLine,
  FormSchema,
  LIST_WORK_TOOL,
  MANAGE_ACTIVITY_TOOL,
  MANAGE_TASK_TOOL,
  NOTEPAD_CREATE_TOOL,
  PRESENT_TOOL,
  READ_WORK_TOOL,
  RUN_CODE_TOOL,
  SAVE_FILE_TOOL,
  TASK_DONE_LINE,
  TASK_LIST_TOOL,
  TASK_TOOL,
  taskLine,
  type ActivitySummary,
  type ActivityView,
  type AgentTasksView,
  type ConversationNews,
  type ConversationView,
  type DocumentSummary,
  type HistoryEntry,
  type PresentArgs,
  type ThreadFile,
  type ThreadListItem,
} from '@overture-os/contracts';
import {
  agentNode,
  agentPageView,
  confirmation,
  conversationView,
  fixtureId,
  historyEntry,
  threadSummary,
} from '@overture-os/contracts/testing';

import { conversationHandlers } from '../handlers';
import { hoursAgo, onDay, TIME_ZONE } from '../testing/hours-ago';
import { chatOf, resultOf, say, toolCall } from '../testing/turns';

import {
  ASSISTANT,
  CHART_FILE,
  COUNT_CHAT,
  FORECAST_CHAT,
  inCompany,
  MONDAY_TASK,
  MORNING_TASK,
  RETURNS_CHAT,
  RETURNS_FILE,
  REVIEW,
  SUPPLIER_CHAT,
} from './data';

type Handlers = Parameters<typeof inCompany>;

/** An entry of a turn once its place in the conversation and its moment, in hours ago, are known. */
type Written = (seq: number, hours: number) => HistoryEntry;

/** The entries of the turns, numbered through; the entries of a turn that began `hours` ago follow half a minute apart. */
const talk = (...turns: [hours: number, entries: Written[]][]) => {
  let seq = 0;
  return turns.flatMap(([hours, entries]) =>
    entries.map((written, index) => {
      const at = hours - index / 120;
      return { ...written(++seq, at), createdAt: hoursAgo(at) };
    }),
  );
};

const question =
  (text: string, more: object = {}): Written =>
  (seq) =>
    historyEntry({
      kind: seq === 1 ? 'task' : 'user_message',
      seq,
      content: { text, ...more },
    });

const answer =
  (...content: [text: string, calls?: Calls, reasoning?: string]): Written =>
  (seq) =>
    say(seq, ...content);

type Calls = ReturnType<typeof toolCall>[];

const result =
  (
    call: Calls[number],
    text: string,
    seconds = 1,
    more: Parameters<typeof resultOf>[2] = {},
  ): Written =>
  (seq, hours) =>
    resultOf(call, seq, {
      text,
      startedAt: hoursAgo(hours),
      finishedAt: hoursAgo(hours - seconds / 3600),
      ...more,
    });

// The returns of the Trail 3

const RETURNS_READ = toolCall(
  'returns',
  'search_returns',
  { model: 'Trail 3', months: 2 },
  { server: 'orders', toolTitle: 'Search the returns' },
);

const LETTERS_READ = toolCall(
  'letters',
  'search_tickets',
  { query: 'Trail 3 too small', limit: 50 },
  { server: 'helpdesk', toolTitle: 'Search the letters' },
);

const RETURNS_COUNTED = toolCall('count', RUN_CODE_TOOL, {
  description: 'Count the returns by reason and size',
  class: 'read',
  script: `const returns = await tools.orders.search_returns({ model: 'Trail 3', months: 2 });
const byReason = Map.groupBy(returns, ({ month, reason }) => month + ' ' + reason);
return [...byReason].map(([key, list]) => [key, list.length]);`,
});

const REPORT: PresentArgs = {
  title: 'Trail 3 returns, two months',
  blocks: [
    {
      kind: 'metrics',
      items: [
        {
          label: 'Returns',
          value: '86',
          detail: '41 last month',
          status: 'error',
        },
        {
          label: 'Too small',
          value: '52',
          detail: '9 last month',
          status: 'warning',
        },
        { label: 'Cost', value: '3,268', detail: '38 a return' },
      ],
    },
    {
      kind: 'chart',
      title: 'Returns by reason',
      variant: 'bar',
      series: ['Last month', 'This month'],
      points: [
        { label: 'Too small', values: [9, 52] },
        { label: 'Damaged', values: [13, 14] },
        { label: 'Changed mind', values: [12, 14] },
        { label: 'Too big', values: [7, 6] },
      ],
    },
  ],
};

const REPORT_SHOWN = toolCall('report', PRESENT_TOOL, REPORT);

const FIRST_TURN: Written[] = [
  question(
    'Returns of the Trail 3 have doubled this month. Why? Show me the numbers.',
    { files: [RETURNS_FILE] },
  ),
  answer(
    '',
    [RETURNS_READ, LETTERS_READ],
    '**Reading the returns** The file has the orders of this month only, so I need the month before to compare.',
  ),
  result(RETURNS_READ, '127 returns, 2 months', 2, {
    sources: [
      {
        number: 1,
        title: 'Returns of the Trail 3, two months',
        url: 'https://orders.fernhill.example/exports/trail-3',
      },
    ],
  }),
  result(LETTERS_READ, '48 letters', 3, {
    sources: [
      {
        number: 2,
        title: 'Letters about the size of the Trail 3',
        url: 'https://help.fernhill.example/views/trail-3',
      },
    ],
  }),
  answer(
    '',
    [RETURNS_COUNTED, REPORT_SHOWN],
    '**Counting by reason** One reason grew six times, the others hardly moved.',
  ),
  result(RETURNS_COUNTED, '[["this month too small", 52]]', 4),
  result(REPORT_SHOWN, 'Shown', 1),
  answer(`One reason explains almost all of it: **"too small"** went from 9 to 52 [1], the others stayed where they were. Sizes M and L give 63 of the 86 returns.

The letters say the same thing in different words [2]: people ordered by our chart and the bike came a size short.

I would look at the size chart first. Shall I check whether the frame changed?`),
];

const DRAWINGS_AGENT = fixtureId(1301);
const SUPPORT_AGENT = fixtureId(1302);

const DRAWINGS_CHECK = toolCall(
  'drawings',
  'start_agent',
  { description: 'Compare the drawings of the frame' },
  { agentIds: [DRAWINGS_AGENT] },
);

const LETTERS_CHECK = toolCall(
  'quotes',
  'start_agent',
  { description: 'Read what customers write' },
  { agentIds: [SUPPORT_AGENT] },
);

const DOCUMENT_WRITTEN = toolCall('document', NOTEPAD_CREATE_TOOL, {
  title: REVIEW.title,
  description: REVIEW.description,
  text: REVIEW.text,
});

const CHART_SAVED = toolCall('chart', SAVE_FILE_TOOL, {
  name: CHART_FILE.name,
});

const report =
  (
    agentId: string,
    description: string,
    text: string,
    toolCalls: number,
    durationMs: number,
  ): Written =>
  (seq) =>
    historyEntry({
      kind: 'child_report',
      seq,
      content: { agentId, description, text, toolCalls, durationMs },
    });

const DRAWINGS_REPORT =
  'The frame changed at the start of the month: the seat tube of the L is **58 cm instead of 56**. The size chart in the shop still shows the old drawing.';

const SECOND_TURN: Written[] = [
  question('Yes, check the frame. And see what people write to support.'),
  answer('I will look at both at once.', [DRAWINGS_CHECK, LETTERS_CHECK]),
  result(DRAWINGS_CHECK, 'Started'),
  result(LETTERS_CHECK, 'Started'),
  report(
    DRAWINGS_AGENT,
    'Compare the drawings of the frame',
    DRAWINGS_REPORT,
    6,
    94_000,
  ),
  report(
    SUPPORT_AGENT,
    'Read what customers write',
    '31 of 48 letters name the size chart. The most common words: "as your chart says".',
    9,
    141_000,
  ),
  answer('Both point to the same place. I am writing it down.', [
    DOCUMENT_WRITTEN,
    CHART_SAVED,
  ]),
  result(DOCUMENT_WRITTEN, documentLine(REVIEW)),
  result(CHART_SAVED, 'Saved', 1, { file: CHART_FILE }),
  answer(`It is the size chart, not the bikes. The new frame is 2 cm longer, and the shop still shows the old drawing.

| What to do | Who | When |
| --- | --- | --- |
| Replace the size chart in the shop | Elena | today |
| Write to the 118 people who wait for a Trail 3 | Boris | by four |
| Ask Ostrand Wheels for drawings of every change | you | this week |

The document has the numbers and two letters to quote.`),
];

const TASK_MADE = toolCall('task', MANAGE_TASK_TOOL, {
  action: 'create',
  title: MONDAY_TASK.title,
  chat: 'this_conversation',
});

const THIRD_TURN: Written[] = [
  question('Good. Give me this summary every Monday at nine.'),
  answer('', [TASK_MADE]),
  result(TASK_MADE, `${taskLine(MONDAY_TASK)}\n${TASK_DONE_LINE.create}`),
  answer(
    'Done. The first one comes on Monday at 9:00, into this chat, with the week before beside it.',
  ),
];

const RETURNS_AGENTS = [
  agentNode({
    agentId: DRAWINGS_AGENT,
    description: 'Compare the drawings of the frame',
    status: 'completed',
    createdAt: hoursAgo(0.5),
    finishedAt: hoursAgo(0.47),
  }),
  agentNode({
    agentId: SUPPORT_AGENT,
    description: 'Read what customers write',
    status: 'completed',
    createdAt: hoursAgo(0.5),
    finishedAt: hoursAgo(0.46),
  }),
];

const viewOf = (
  { state: _state, stateAt: _stateAt, projectId, ...thread }: ThreadListItem,
  overrides: Partial<ConversationView>,
) =>
  conversationView({
    thread: threadSummary(thread),
    projectId,
    ...overrides,
  });

const settled = { contextTokens: 41_200, costUsd: 0.38 };

const tasksOf = (
  subjects: [subject: string, description: string][],
  done: number,
): AgentTasksView => {
  const statusOf = (index: number) => {
    if (index < done) return 'completed';

    return index === done ? 'in_progress' : 'pending';
  };

  return {
    tasks: subjects.map(([subject, description], index) => ({
      id: index + 1,
      subject,
      description,
      progressLabel: null,
      status: statusOf(index),
    })),
    delegations: [],
  };
};

const planHandler = (tasks: AgentTasksView) =>
  http.get('/api/agents/:agentId/tasks', () => HttpResponse.json(tasks));

const REVIEW_SUMMARY: DocumentSummary = {
  id: REVIEW.id,
  title: REVIEW.title,
  description: REVIEW.description,
  report: false,
  version: REVIEW.version,
  writer: 'Chat',
  person: null,
  chars: REVIEW.chars,
  writing: false,
  updatedAt: REVIEW.updatedAt,
  proposal: null,
};

const RETURNS_FILES: ThreadFile[] = [
  {
    ...CHART_FILE,
    createdAt: hoursAgo(0.45),
    addedBy: { agentId: RETURNS_CHAT.id, name: 'Chat', chat: true },
  },
  { ...RETURNS_FILE, createdAt: hoursAgo(2), addedBy: null },
];

const returnsHandlers = (entries: HistoryEntry[]): Handlers => [
  ...conversationHandlers(
    viewOf(RETURNS_CHAT, {
      chat: chatOf(settled),
      entries,
      agents: RETURNS_AGENTS,
      trackerTasks: [
        { id: MONDAY_TASK.id, title: MONDAY_TASK.title, ledBy: 'user' },
      ],
      grantedTools: [
        { server: 'helpdesk', tool: 'add_note', title: 'Add a note' },
      ],
    }),
  ),
  http.get('/api/threads/:threadId/documents', () =>
    HttpResponse.json({ documents: [REVIEW_SUMMARY] }),
  ),
  http.get('/api/threads/:threadId/files', () =>
    HttpResponse.json({ files: RETURNS_FILES }),
  ),
  http.get('/api/threads/:threadId/forks', () =>
    HttpResponse.json({
      threads: [
        threadSummary({
          id: fixtureId(1120),
          title: 'What if we pay for the exchange',
          createdAt: hoursAgo(0.3),
          updatedAt: hoursAgo(0.3),
        }),
      ],
    }),
  ),
  planHandler(
    tasksOf(
      [
        ['Compare the two months', 'Returns of the Trail 3 by reason and size'],
        ['Find what changed', 'The frame, the chart, the packaging'],
        ['Write it down', 'One page for Elena and Boris'],
      ],
      3,
    ),
  ),
];

/** The conversation from the first question to the scheduled summary. */
export const returnsTalk = returnsHandlers(
  talk([2, FIRST_TURN], [0.5, SECOND_TURN], [0.2, THIRD_TURN]),
);

/** The same conversation after the agents came back with the cause. */
export const returnsExplained = returnsHandlers(
  talk([0.7, FIRST_TURN], [0.2, SECOND_TURN]),
);

/** The same conversation after its first answer. */
export const returnsFirstAnswer = conversationHandlers(
  viewOf(RETURNS_CHAT, {
    chat: chatOf(settled),
    entries: talk([0.1, FIRST_TURN]),
  }),
);

/** The chat of the agent that compared the drawings. */
export const DRAWINGS_TAB = {
  kind: 'agent',
  agentId: DRAWINGS_AGENT,
  name: 'Compare the drawings of the frame',
} as const;

const WIKI_READ = toolCall(
  'wiki',
  'read_page',
  { page: 'Trail 3 / Frame drawings' },
  { server: 'wiki', toolTitle: 'Read a page' },
);

export const drawingsAgentHandler = http.get(
  `/api/agents/${DRAWINGS_AGENT}/history`,
  () =>
    HttpResponse.json(
      agentPageView({
        agent: {
          agentId: DRAWINGS_AGENT,
          threadId: RETURNS_CHAT.id,
          description: 'Compare the drawings of the frame',
          status: 'completed',
          createdAt: hoursAgo(0.5),
          finishedAt: hoursAgo(0.47),
        },
        entries: talk([
          0.5,
          [
            question(
              'Compare the drawings of the Trail 3 frame before and after this month. Name every length that changed and say whether the size chart in the shop follows.',
            ),
            answer(
              'I will start with the drawings in the wiki.',
              [WIKI_READ],
              '**Finding the drawings** The page keeps both versions.',
            ),
            result(WIKI_READ, 'Two drawings, the last one three weeks old', 2),
            answer(`${DRAWINGS_REPORT}

| Size | Before | Now |
| --- | --- | --- |
| S | 48 cm | 49 cm |
| M | 52 cm | 54 cm |
| L | 56 cm | 58 cm |`),
          ],
        ]),
      }),
    ),
);

// The forecast at work

const FORECAST_PLAN = toolCall('plan', TASK_LIST_TOOL, {});

const STOCK_READ = toolCall(
  'stock',
  'list_stock',
  { group: 'bicycles' },
  { server: 'warehouse', toolTitle: 'List the stock' },
);

const SALES_READ = toolCall(
  'sales',
  'sales_by_week',
  { weeks: 26 },
  { server: 'orders', toolTitle: 'Sales by week', state: 'sending' },
);

const FORECAST_AGENTS = [
  ['Trail models', 'completed'],
  ['City models', 'working'],
  ['Children’s bicycles', 'working'],
] as const;

const FORECAST_LAUNCH = toolCall(
  'forecast',
  TASK_TOOL,
  {
    subagentType: 'Stock keeper',
    items: FORECAST_AGENTS.map(([name]) => name),
  },
  { agentIds: FORECAST_AGENTS.map((_, index) => fixtureId(1310 + index)) },
);

export const forecastAtWork: Handlers = [
  ...conversationHandlers(
    viewOf(FORECAST_CHAT, {
      chat: chatOf({ status: 'working', contextTokens: 28_400, costUsd: 0.21 }),
      entries: talk([
        0.1,
        [
          question(
            'How many bicycles of each model should we order for the next quarter? Take the last half year, and do not forget the Trail 3 returns.',
          ),
          answer(
            'I will plan it by group, so that each one gets its own look.',
            [FORECAST_PLAN, STOCK_READ],
          ),
          result(FORECAST_PLAN, 'ok'),
          result(STOCK_READ, '14 models, 612 bicycles', 2),
          answer(
            'The warehouse holds 612 bicycles, 74 of them are returns that can be sold again. Three agents count the need of each group.',
            [FORECAST_LAUNCH],
          ),
          result(FORECAST_LAUNCH, 'Started'),
          answer(
            '',
            [SALES_READ],
            '**Reading the sales** The half year has two sales weeks that would lift the average, so I take them out.',
          ),
        ],
      ]),
      agents: FORECAST_AGENTS.map(([description, status], index) =>
        agentNode({
          agentId: fixtureId(1310 + index),
          name: 'Stock keeper',
          description,
          status,
          createdAt: hoursAgo(0.07),
          finishedAt: status === 'completed' ? hoursAgo(0.02) : null,
        }),
      ),
    }),
  ),
  planHandler(
    tasksOf(
      [
        ['Read the stock', 'Every bicycle in the warehouse and on its way'],
        ['Count the need by group', 'Trail, City and children’s bicycles'],
        ['Add the returns', 'Those that can be sold again'],
        ['Write the order', 'A table for Clara to approve'],
      ],
      1,
    ),
  ),
];

// The letter that waits for a yes

const SUPPLIER_LETTER = {
  to: 'quality@ostrand-wheels.example',
  subject: 'Order 7731: rims out of true',
  text: `Dear Mr Ostrand,

40 of the 200 rims of order 7731 are out of true by more than 0.8 mm. It cost us two days of the wheel line.

Please send 40 new rims by Friday and tell us what you will check from now on.

Thank you for the quick delivery of the hubs last week.

Anna Smith, Fernhill Cycles`,
};

const CHECKS_READ = toolCall(
  'checks',
  'read_quality_checks',
  { order: 7731 },
  { server: 'warehouse', toolTitle: 'Read the quality checks' },
);

const LETTER_SENT = toolCall('letter', 'send_letter', SUPPLIER_LETTER, {
  server: 'mail',
  toolTitle: 'Send a letter',
  state: 'awaiting_confirmation',
});

export const letterWaits = conversationHandlers(
  viewOf(SUPPLIER_CHAT, {
    chat: chatOf({
      status: 'awaiting_confirmation',
      contextTokens: 12_300,
      costUsd: 0.06,
    }),
    entries: talk([
      0.7,
      [
        question(
          'Write to Ostrand Wheels about the bent rims of order 7731. Short, no threats, and we need new ones by Friday.',
        ),
        answer('', [CHECKS_READ]),
        result(CHECKS_READ, '40 of 200 rims failed', 2),
        answer(
          'The warehouse checked all 200 rims: 40 are out of true. The letter names the number, asks for one thing and gives one day. Look at it before it goes.',
          [LETTER_SENT],
        ),
      ],
    ]),
    decisions: [
      confirmation({
        decisionId: fixtureId(1501),
        agentId: 'root',
        callId: LETTER_SENT.callId,
        description: 'Chat',
        tool: LETTER_SENT.tool,
        toolTitle: LETTER_SENT.toolTitle,
        server: LETTER_SENT.server,
        args: SUPPLIER_LETTER,
        argLabels: { to: 'To', subject: 'Subject', text: 'Letter' },
        content: SUPPLIER_LETTER,
        createdAt: hoursAgo(0.6),
      }),
    ],
  }),
);

// The question before the stock count

const COUNT_FORM = FormSchema.parse({
  title: 'Stock count',
  steps: [
    {
      kind: 'choice',
      id: 'day',
      header: 'Day',
      question: 'When should the count start?',
      description: 'Shipping stops for the time of the count.',
      options: [
        {
          label: 'Saturday morning',
          description: 'No parcels leave that day; eight people can come',
        },
        {
          label: 'Friday evening',
          description: 'Two hours of parcels move to Monday; five people',
        },
        {
          label: 'Zone by zone over the week',
          description: 'Nothing stops, but the numbers settle later',
        },
      ],
    },
    {
      kind: 'choice',
      id: 'zones',
      header: 'Zones',
      question: 'Which zones do we count twice?',
      multiSelect: true,
      options: [
        { label: 'Frames' },
        { label: 'Small parts' },
        { label: 'Returns' },
      ],
    },
  ],
});

const COUNT_ASKED = toolCall('ask', ASK_USER_TOOL, COUNT_FORM, {
  state: 'awaiting_confirmation',
});

export const countAsks = conversationHandlers(
  viewOf(COUNT_CHAT, {
    chat: chatOf({
      status: 'awaiting_confirmation',
      contextTokens: 9800,
      costUsd: 0.04,
    }),
    entries: talk([
      1.6,
      [
        question(
          'Make a plan for the yearly stock count. David has eight people, and we should not stop shipping for long.',
        ),
        answer(
          `Here is what I have so far:

- **Zones.** Frames, wheels, small parts, returns: four teams of two.
- **Order.** Small parts first, they take the longest.
- **After the count.** Clara compares it with the books the next day.

Two things only you can decide.`,
          [COUNT_ASKED],
        ),
      ],
    ]),
    decisions: [
      confirmation({
        decisionId: fixtureId(1502),
        agentId: 'root',
        callId: COUNT_ASKED.callId,
        description: 'Chat',
        kind: AGENTS_QUESTION_CONFIRMATION,
        tool: COUNT_ASKED.tool,
        server: null,
        args: COUNT_FORM,
        content: COUNT_FORM,
        createdAt: hoursAgo(1.5),
      }),
    ],
  }),
);

// The assistant

const news =
  ({ id, title }: ThreadListItem, event: ConversationNews['event']): Written =>
  (seq) =>
    historyEntry({
      kind: 'notice',
      seq,
      content: { text: event, news: { conversationId: id, title, event } },
    });

const activityCall = (callId: string, title: string) =>
  toolCall(callId, MANAGE_ACTIVITY_TOOL, {
    action: 'start',
    title,
    goal: title,
    entry: 'Started',
  });

const CHART_WATCHED = activityCall('watch', 'New size chart in the shop');

const CHATS_READ = toolCall('chats', LIST_WORK_TOOL, {});

const MEETING_READ = toolCall('meeting', READ_WORK_TOOL, {
  link: activityPath(ASSISTANT.threadId, fixtureId(1601)),
});

const ACTIVITIES: ActivitySummary[] = [
  {
    id: fixtureId(1601),
    title: 'Day for the meeting with Ostrand Wheels',
    status: 'needs_decision',
    time: null,
    updatedAt: hoursAgo(0.8),
    lastEntry: {
      text: 'They offer Tuesday at 10 or Thursday at 15. Which one do you take?',
      at: hoursAgo(0.8),
    },
  },
  {
    id: fixtureId(1602),
    title: 'New size chart in the shop',
    status: 'in_progress',
    time: {
      nextRunAt: onDay(1, 9),
      paused: false,
      access: 'read',
      lastRefusal: null,
      when: {
        rule: { kind: 'daily', time: '09:00' },
        timeZone: TIME_ZONE,
        endDate: null,
      },
    },
    updatedAt: hoursAgo(1.2),
    lastEntry: {
      text: 'Elena has the drawing. The shop still shows the old chart.',
      at: hoursAgo(1.2),
    },
  },
  {
    id: fixtureId(1603),
    title: 'Weekly operations report',
    status: 'done',
    time: null,
    updatedAt: hoursAgo(3),
    lastEntry: { text: 'The report is ready, 2 pages.', at: hoursAgo(3) },
  },
  {
    id: fixtureId(1604),
    title: 'Answers about the warehouse move',
    status: 'in_progress',
    time: null,
    updatedAt: hoursAgo(25),
    lastEntry: {
      text: 'Four of six people answered. Clara and Felix have until tomorrow.',
      at: hoursAgo(25),
    },
  },
  {
    id: fixtureId(1605),
    title: 'Room for the Monday meeting',
    status: 'done',
    time: null,
    updatedAt: hoursAgo(30),
    lastEntry: { text: 'Booked the large room from 9:30.', at: hoursAgo(30) },
  },
];

/** The activity the panel opens: the size chart Olive watches. */
export const CHART_ACTIVITY: ActivityView = {
  ...ACTIVITIES[1]!,
  goal: 'Look at the shop every morning until the size chart of the Trail 3 shows the new frame, then tell Anna and Boris.',
  feed: [
    {
      kind: 'message',
      seq: 5,
      at: hoursAgo(1.8),
      author: 'user',
      text: 'Try the import again. And watch the shop until Elena changes the size chart.',
      fileNames: [],
    },
    {
      kind: 'entry',
      id: 'e1',
      at: hoursAgo(1.7),
      text: 'Started to watch the page of the Trail 3 in the shop.',
      status: 'in_progress',
      links: [],
    },
    {
      kind: 'message',
      seq: 8,
      at: hoursAgo(1.7),
      author: 'assistant',
      text: 'The import is running. I look at the page of the Trail 3 every morning at 9:00 and write to you and Boris once the new chart is there.',
      fileNames: [],
    },
    {
      kind: 'entry',
      id: 'e2',
      at: hoursAgo(1.6),
      text: 'Sent Elena the drawing and the table of lengths.',
      status: null,
      links: [
        {
          state: 'open',
          kind: 'chat',
          title: RETURNS_CHAT.title ?? '',
          href: `/chat/${RETURNS_CHAT.id}`,
        },
      ],
    },
    {
      kind: 'entry',
      id: 'e3',
      at: hoursAgo(1.2),
      text: 'Elena has the drawing. The shop still shows the old chart.',
      status: null,
      links: [
        {
          state: 'open',
          kind: 'document',
          title: REVIEW.title,
          href: `/space/documents/${REVIEW.id}`,
        },
      ],
    },
  ],
};

const DAY_WITH_ASSISTANT = talk(
  [
    4,
    [
      question('Good morning. What needs me today?'),
      answer(
        '',
        [CHATS_READ],
        '**Looking through the chats** Two of them wait for a decision.',
      ),
      result(CHATS_READ, '6 chats', 1),
      answer(`Good morning, Anna. Three things, the first one before noon:

1. **The letter to Ostrand Wheels** is written and waits for your yes.
2. **The stock count** needs a day: Saturday or Friday evening.
3. **7 returns yesterday**, 5 of them the Trail 3 again.

The carrier price list did not come in: the import failed at 7:00. I can try once more.`),
    ],
  ],
  [
    1.8,
    [
      question(
        'Try the import again. And watch the shop until Elena changes the size chart.',
      ),
      answer('', [CHART_WATCHED]),
      result(CHART_WATCHED, 'Started', 1, { activityId: CHART_ACTIVITY.id }),
      answer(
        'The import is running. I look at the page of the Trail 3 every morning at 9:00 and write to you and Boris once the new chart is there.',
      ),
      news(RETURNS_CHAT, 'finished'),
      news(COUNT_CHAT, 'needs_decision'),
    ],
  ],
  [
    0.8,
    [
      question('What did Ostrand say about the meeting?'),
      answer('', [MEETING_READ]),
      result(MEETING_READ, 'Two times', 1, { activityId: ACTIVITIES[0]!.id }),
      answer(`They offer two times next week:

- **Tuesday, 10:00** — you are free until noon.
- **Thursday, 15:00** — right after your call with David.

Tuesday looks calmer. Shall I take it?`),
    ],
  ],
);

export const assistantDay: Handlers = [
  ...conversationHandlers(
    conversationView({
      thread: threadSummary({
        id: ASSISTANT.threadId,
        title: ASSISTANT.name,
        forkable: false,
      }),
      chat: chatOf({ contextTokens: 63_000, costUsd: 1.12 }),
      entries: DAY_WITH_ASSISTANT,
      trackerTasks: [
        { id: MORNING_TASK.id, title: MORNING_TASK.title, ledBy: 'user' },
        { id: MONDAY_TASK.id, title: MONDAY_TASK.title, ledBy: 'user' },
        ...ACTIVITIES.map(({ id, title }) => ({
          id,
          title,
          ledBy: 'assistant' as const,
        })),
      ],
    }),
  ),
  http.get('/api/assistant/activities', () =>
    HttpResponse.json({ activities: ACTIVITIES }),
  ),
  http.get('/api/assistant/activities/:id', () =>
    HttpResponse.json(CHART_ACTIVITY),
  ),
];
