import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { conversationView } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { ProjectLists } from '@ui/features/projects/project-lists';
import { PreviousRuns } from '@ui/features/tracker/previous-runs';
import { InConversation } from '../environments';
import { conversationHandlers, uses } from '../handlers';

import {
  COLLEAGUE_PROJECT,
  EARLIER_RUNS,
  MANY_THREADS,
  PROJECT_VIEW,
  run,
  TASK_ID,
} from './data';

const openChat = conversationHandlers(conversationView());

const runsAnswer = (resolver: Parameters<typeof http.get>[1]) =>
  uses(http.get('/api/tracker/tasks/:id/runs', resolver));

const previousRuns = () => (
  <PreviousRuns taskId={TASK_ID} lastRunId={run().id} />
);

const meta = preview.meta({
  title: 'Blocks/Tasks/Tracker conversations',
  component: ProjectLists,
  args: { project: PROJECT_VIEW },
  decorators: [
    (Story) => (
      <InConversation threadId="t1">
        <div className="flex max-w-xl flex-col gap-6 p-4">
          <Story />
        </div>
      </InConversation>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `Plain rows under a heading: the chats and documents of a project, and the runs of a task before the last one. They hold only what belongs to one project or one task; the list of all chats is the sidebar's.

- A chat's title is the one of the list of chats, on one line, cut at its end. Its time is that of the last change, which also orders the rows. Above the title stands the state of the chat, unless the agent finished and the answer was read.
- A run shows the first line of its answer without markup, or the reason it has none, which wraps and is never cut; the date is never cut. A dot marks an answer not yet read.
- Runs are grouped "Last 7 days", then by month, with the year for another one; no group is empty.
- 20 rows are shown; "Show more" adds 20, moves focus to the first new one and leaves once nothing is left.
- A task without earlier runs and a project without documents have no such section.

Keyboard and screen readers:

- A section with a heading over a list; a group of runs has a heading one level down and its own list.
- The name of a chat's link says the title, the state and the time; of a run "{first line}, {date}", with ", new answer" while unread.
- Tab moves over the rows; Enter opens a link, Enter or Space the button of a document. The focus ring stands inside the row. A run whose chat is deleted or never was is no link and takes no focus.
- A new row stands first and does not move focus. A change of state is not announced.
- A state and a refusal are told by the shape of the icon and by words, not by colour.`,
      },
    },
  },
  ...uses(
    ...openChat,
    http.get('/api/tracker/tasks/:id/runs', () =>
      HttpResponse.json({ runs: EARLIER_RUNS, nextCursor: null }),
    ),
  ),
});

export const ProjectChatsAndDocuments = meta.story();

export const NoChats = meta.story({ args: { project: COLLEAGUE_PROJECT } });

export const EmptyProject = meta.story({
  args: { project: { ...PROJECT_VIEW, threads: [], documents: [] } },
});

export const ManyChats = meta.story({
  args: { project: { ...PROJECT_VIEW, threads: MANY_THREADS, documents: [] } },
});

export const Runs = meta.story({ render: previousRuns });

export const RunsMore = meta.story({
  tags: ['!autodocs'],
  render: previousRuns,
  ...runsAnswer(() =>
    HttpResponse.json({ runs: EARLIER_RUNS, nextCursor: 'next' }),
  ),
});

export const RunsLoading = meta.story({
  tags: ['!autodocs'],
  render: previousRuns,
  ...runsAnswer(() => delay('infinite')),
});

export const RunsLoadError = meta.story({
  tags: ['!autodocs'],
  render: previousRuns,
  ...runsAnswer(() => apiError(500, 'INTERNAL', 'Database is down')),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});

export const NarrowRuns = meta.story({
  tags: ['!autodocs'],
  render: previousRuns,
  globals: { viewport: { value: 'mobile2' } },
});
