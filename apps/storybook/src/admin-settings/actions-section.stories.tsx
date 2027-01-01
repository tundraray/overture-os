import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { screen } from 'storybook/test';

import type { AdminAction, AdminActionPage } from '@overture-os/contracts';
import { fixtureId, fixtureTime } from '@overture-os/contracts/testing';

import { ActionsSection } from '@/features/admin/actions/actions-section';
import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';
import { ANNA } from '../testing/people';

const actions = '/api/admin/actions';

const anna = { ...ANNA, email: 'anna@corp.example' };

const created: AdminAction = {
  id: 'a1',
  at: fixtureTime(0),
  user: anna,
  conversation: { id: fixtureId(601), kind: 'chat' },
  agent: 'Incident triage',
  ground: { kind: 'card' },
  tool: 'create_issue',
  server: 'jira',
  target: [{ name: 'project', value: 'OPS' }],
  otherArgs: [
    { name: 'summary', chars: 42 },
    { name: 'token', chars: null },
  ],
  outcome: 'success',
  refusalReason: null,
  calls: [],
};

const script: AdminAction = {
  ...created,
  id: 'a2',
  conversation: { id: fixtureId(602), kind: 'assistant' },
  ground: { kind: 'tracker_task' },
  tool: 'close_stale_issues',
  server: null,
  target: [],
  otherArgs: [{ name: 'days', chars: 2 }],
  outcome: null,
  calls: [
    {
      tool: 'update_issue',
      server: 'jira',
      target: [{ name: 'issue', value: 'OPS-118' }],
      otherArgs: [],
      outcome: 'success',
      refusalReason: null,
    },
    {
      tool: 'update_issue',
      server: 'jira',
      target: [{ name: 'issue', value: 'OPS-121' }],
      otherArgs: [],
      outcome: 'tool_error',
      refusalReason: null,
    },
  ],
};

const answers = (page: AdminActionPage) =>
  http.get(actions, () => HttpResponse.json(page));

const shown = async () => {
  await screen.findAllByText(ANNA.name, {}, { timeout: 10_000 });
};

const meta = preview.meta({
  title: 'Blocks/Admin settings/Actions section',
  component: ActionsSection,
  render: () => <WebShell path="/admin/actions" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The journal of what agents sent to outside systems, last sent first, 50 a page with "Show more".

- The calls of a script stand under the row of its run.
- An argument's content is not shown: its name with its length, a secret one by its name alone.
- Nothing is opened or changed here.`,
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      signedIn({ isAdmin: true }),
      answers({ actions: [script, created], nextCursor: 'next' }),
    );
  },
});

export const Filled = meta.story({ play: shown });

export const Empty = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(answers({ actions: [], nextCursor: null }));
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get(actions, () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(actions, () => apiError(500, 'INTERNAL', 'Internal error')),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  play: shown,
});
