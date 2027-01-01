import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import type { AgentTasksView } from '@overture-os/contracts';

import type { Resource } from '@ui/lib';
import {
  SessionTaskList,
  type SessionTaskListProps,
} from '@ui/shared/session-task-list';

const VIEW: AgentTasksView = {
  tasks: [
    {
      id: 1,
      subject: 'Split the question into directions',
      description: 'Three directions at most',
      progressLabel: null,
      status: 'completed',
    },
    {
      id: 2,
      subject: 'Collect data for three directions',
      description: 'Releases and rollbacks of the last year',
      progressLabel: 'Collecting data for three directions',
      status: 'in_progress',
    },
    {
      id: 3,
      subject: 'Write the answer',
      description: 'One page',
      progressLabel: null,
      status: 'pending',
    },
  ],
  delegations: [
    {
      agentId: 'a1',
      subagent: 'Plan',
      item: 'Split the question into directions',
      status: 'completed',
      answer: 'Three directions: the runbook, the rollbacks and the alerts.',
      reason: null,
    },
    {
      agentId: 'a2',
      subagent: 'Collector',
      item: 'Guides of the duty engineers',
      status: 'failed',
      answer: null,
      reason: 'the step limit is used up',
    },
    {
      agentId: 'a3',
      subagent: 'Collector',
      item: 'Rollbacks of the last year',
      status: 'running',
      answer: null,
      reason: null,
    },
    {
      agentId: 'a4',
      subagent: 'Writer',
      item: 'Draft the summary',
      status: 'running',
      answer: null,
      reason: null,
    },
    {
      agentId: 'a5',
      subagent: 'Writer',
      item: 'Translate the summary',
      status: 'cancelled',
      answer: null,
      reason: null,
    },
  ],
};

const read = (
  status: Resource<AgentTasksView>['status'],
  data?: AgentTasksView,
): Resource<AgentTasksView> => ({ status, data, error: null, reload: fn() });

/** The list on a page, with one agent that waits for the user. */
const PageTasks = ({ tasks }: Pick<SessionTaskListProps, 'tasks'>) => (
  <SessionTaskList
    tasks={tasks}
    layout="page"
    awaitingAgents={new Set(['a4'])}
    onOpenAgent={fn()}
  />
);

const meta = preview.meta({
  title: 'Blocks/Agent steps/Run task list',
  component: PageTasks,
  args: {
    tasks: read('ready', VIEW),
  },
  decorators: [
    (Story) => (
      <div className="max-w-2xl">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          "The tasks of one session, a conversation or a deep agent, and under them the deep agent's delegations. The agent keeps the list; it updates live and is read only: to change it the person asks the chat.",
          '',
          '**Rules**',
          '- Tasks go by number, which is not shown; delegations in the order they were given. No status word on a task row: the icon shows it.',
          '- A task in work shows its in-work text, when the agent gave one, and it shimmers.',
          '- The summary counts only the statuses that occur, running first.',
          '- Subjects, items, answers and reasons are shown as they came, not translated, cut only at the end.',
          '- A live change does not reorder rows or move the ones in view.',
          '',
          '**Keyboard and focus**',
          "- Tab goes through the task rows that have a description, then through the delegation rows. Enter and Space open a description or the subagent's tab.",
          '',
          '**Announced**',
          '- Lists named "Plan" and "Delegations"; the summary is text before the list.',
          '- A task row with a description is a button with `aria-expanded` and `aria-controls`; it is read "{subject}, {status}".',
          '- A delegation is a button named by the subagent, the item and the status. Status icons are decorative: the word carries the status, not colour.',
          '- New rows and status changes are not announced.',
        ].join('\n'),
      },
    },
  },
});

export const PlanAndDelegations = meta.story();

export const PlanOnly = meta.story({
  render: () => <SessionTaskList tasks={read('ready', VIEW)} layout="panel" />,
});

export const Loading = meta.story({ args: { tasks: read('loading') } });
export const Failed = meta.story({ args: { tasks: read('error') } });
export const Empty = meta.story({
  args: { tasks: read('ready', { tasks: [], delegations: [] }) },
});
export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
