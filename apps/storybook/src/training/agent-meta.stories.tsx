import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import { agentPageView, recordSummary } from '@overture-os/contracts/testing';

import { deepAgentOrigin } from '@/test/fixtures';
import { AgentMeta } from '@ui/features/agents/agent-meta';
import { InShell, LibraryRead } from '../environments';

const record = (version: number) =>
  http.get('/api/library', () =>
    HttpResponse.json([
      recordSummary({
        id: deepAgentOrigin().recordId,
        kind: 'deep_agent',
        name: 'Research',
        version,
      }),
    ]),
  );

const libraryAgent = agentPageView({
  agent: { origin: deepAgentOrigin() },
}).agent;

const meta = preview.meta({
  title: 'Blocks/Activities and agent tab/Agent meta',
  component: AgentMeta,
  args: { agent: agentPageView().agent },
  decorators: [
    (Story) => (
      <InShell>
        <LibraryRead />
        <div className="max-w-md">
          <Story />
        </div>
      </InShell>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The first line of an agent’s feed: model or CLI, when it started and, for a sub-agent of a sub-agent, its parent, a button that opens the parent’s tab. No tokens and no cost. An agent from the library has a second line with its record and the version it started on; “changed after the run” stands under it without a button, since only “Start over” restarts an agent.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(record(1));
  },
});

export const Model = meta.story();

export const FromParent = meta.story({
  args: {
    agent: agentPageView({
      agent: { parentId: 'a0', parentDescription: 'Collects the logs' },
    }).agent,
  },
});

export const Cli = meta.story({
  args: { agent: agentPageView({ agent: { model: 'codex' } }).agent },
});

export const FromLibrary = meta.story({ args: { agent: libraryAgent } });

export const ChangedAfterRun = meta.story({
  args: { agent: libraryAgent },
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(record(3));
  },
});

export const Narrow = meta.story({
  args: {
    agent: agentPageView({
      agent: {
        parentId: 'a0',
        parentDescription:
          'Collects the logs of every service of the checkout for the last week',
        origin: deepAgentOrigin(),
      },
    }).agent,
  },
  globals: { viewport: { value: 'mobile2' } },
});
