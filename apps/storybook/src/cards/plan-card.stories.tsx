import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import type { AgentTasksView } from '@overture-os/contracts';
import { conversationView, historyEntry } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { conversationHandlers } from '../handlers';

const CALL = {
  callId: 'c1',
  tool: 'task_list',
  server: null,
  args: {},
} as const;

const PLAN = conversationView({
  entries: [
    historyEntry({
      kind: 'task',
      seq: 1,
      content: { text: 'Find out why the checkout is slow' },
    }),
    historyEntry({
      kind: 'model_answer',
      seq: 2,
      content: {
        text: 'I will go step by step.',
        toolCalls: [{ ...CALL, state: 'done' }],
      },
    }),
    historyEntry({
      kind: 'tool_result',
      seq: 3,
      content: { ...CALL, text: 'ok' },
    }),
  ],
});

const TASKS = [
  {
    id: 1,
    subject: 'Read the error log',
    description: 'The last 24 hours',
    progressLabel: null,
    status: 'completed',
  },
  {
    id: 2,
    subject: 'Compare with the last release',
    description: 'The changes of the checkout service',
    progressLabel: 'Comparing with the last release',
    status: 'in_progress',
  },
  {
    id: 3,
    subject: 'Write the report',
    description: 'One page with the cause and the fix',
    progressLabel: null,
    status: 'pending',
  },
] satisfies AgentTasksView['tasks'];

const tasksAnswer = (tasks: AgentTasksView['tasks']) =>
  http.get('/api/agents/:agentId/tasks', () =>
    HttpResponse.json({ tasks, delegations: [] } satisfies AgentTasksView),
  );

const meta = preview.meta({
  title: 'Blocks/Chat cards/Plan card',
  component: Conversation,
  args: { threadId: PLAN.thread.id },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          "The conversation's current plan, on the place of the turn's first task-list call: every plan card of the conversation shows the same list and changes with it. The first five tasks show without numbers, the rest open under «N more»; a task with a description opens it in place, and these rows are the only part of the card that presses besides «Open». A change of the list is shown without animation.",
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(...conversationHandlers(PLAN), tasksAnswer(TASKS));
  },
});

export const InProgress = meta.story();

export const Empty = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(tasksAnswer([]));
  },
});

export const Failed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(
        '/api/agents/:agentId/tasks',
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/agents/:agentId/tasks', () => delay('infinite')));
  },
});

/** More tasks than show at once, none of them in progress. */
export const ManyTasks = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      tasksAnswer(
        Array.from({ length: 8 }, (_, index) => ({
          id: index + 1,
          subject: `Check service ${index + 1}`,
          description: 'Errors and latency of the last night',
          progressLabel: null,
          status: index < 3 ? 'completed' : 'pending',
        })),
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
