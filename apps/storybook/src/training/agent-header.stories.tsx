import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { screen, userEvent } from 'storybook/test';

import type { AgentPageView } from '@overture-os/contracts';
import {
  agentPageView,
  conversationView,
  recordSummary,
} from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { deepAgentOrigin } from '@/test/fixtures';
import { AgentTabHeader } from '@ui/features/agents/agent-header';
import { AgentTab } from '@ui/features/agents/agent-tab';
import { AgentFeedProvider } from '@ui/features/chat/feed/agent-feed-provider';
import { InConversation } from '../environments';
import { reads } from '../handlers';
import { PanelTab } from '../testing/panel-tab';
import { pressButton, text } from '../testing/play';

import { AGENT_ENTRIES } from './agent-data';

type Status = AgentPageView['agent']['status'];

/** Each story's agent, by its id: the history answers by it. */
const AGENTS: Record<string, Partial<AgentPageView['agent']>> = {
  working: { status: 'working' },
  awaiting: { status: 'awaiting_confirmation' },
  interrupted: { status: 'interrupted' },
  completed: { status: 'completed' },
  failed: { status: 'failed', failureReason: 'The model did not answer' },
  stopped: { status: 'stopped' },
  library: { status: 'completed', origin: deepAgentOrigin() },
  gone: {
    status: 'completed',
    origin: {
      ...deepAgentOrigin(),
      recordId: '00000000-0000-4000-8000-000000000404',
    },
  },
};

const history = http.get('/api/agents/:agentId/history', ({ params }) => {
  const agentId = String(params['agentId']);
  return HttpResponse.json(
    agentPageView({
      agent: {
        agentId,
        description: 'Collect the logs of the checkout',
        ...AGENTS[agentId],
      },
      entries: AGENT_ENTRIES,
    }),
  );
});

const library = http.get('/api/library', () =>
  HttpResponse.json([
    recordSummary({
      id: deepAgentOrigin().recordId,
      kind: 'deep_agent',
      name: 'Research',
      version: 2,
    }),
  ]),
);

const run = http.get('/api/agents/:agentId/run', () =>
  HttpResponse.json({
    origin: deepAgentOrigin(),
    brief: {
      question: 'Why did the payments fail?',
      boundaries: '',
      result: '',
    },
  }),
);

const of = (status: Status | 'awaiting' | 'library' | 'gone') => ({
  args: { agentId: status },
});

const meta = preview.meta({
  title: 'Blocks/Activities and agent tab/Agent header',
  component: AgentTabHeader,
  args: { name: 'Collect the logs', agentId: 'working' },
  render: ({ agentId, name }: { agentId: string; name: string }) => (
    <InConversation threadId="t1">
      <div className="max-w-[640px]">
        <AgentFeedProvider agentId={agentId}>
          <AgentTabHeader name={name} />
        </AgentFeedProvider>
      </div>
    </InConversation>
  ),
  parameters: {
    docs: {
      description: {
        component: [
          'The first row of a sub-agent’s tab: its name, status and the one control the status allows, “Stop” or “Start over”.',
          '',
          '- One command at a time: a second press while the first is in flight does nothing. The status is not guessed, it follows what was read; a failure shows a toast and reads the agent again.',
          '- “Start over” of a library run says which version will start; a record that is gone blocks it. It opens the new agent’s tab and this one stays.',
          '- The control is one element that changes its label, so focus stays on it after “Stop”. A stopped test run has no control left: focus goes to the title.',
          '- Narrower than 448 px the control is in the “…” menu.',
        ].join('\n'),
      },
    },
  },
  ...reads(conversationView(), history, library, run),
});

export const Working = meta.story();
export const AwaitingConfirmation = meta.story(of('awaiting'));
export const Interrupted = meta.story(of('interrupted'));
export const Completed = meta.story(of('completed'));
export const Failed = meta.story(of('failed'));
export const Stopped = meta.story(of('stopped'));

/** The header in its tab, which reads the library: what “Start over” will run is its description. */
const inTab = (agentId: 'library' | 'gone') => ({
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' } as const,
  args: { agentId },
  render: () => (
    <InConversation threadId="t1">
      <PanelTab>
        <AgentTab
          agentId={agentId}
          name="Collect the logs"
          onClose={() => undefined}
        />
      </PanelTab>
    </InConversation>
  ),
  play: async () => {
    await userEvent.hover(
      await screen.findByRole(
        'button',
        { name: text('agents.header.restart') },
        { timeout: 5000 },
      ),
    );
  },
});

export const LibraryRun = meta.story(inTab('library'));
export const RecordGone = meta.story(inTab('gone'));

export const StopFailed = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView(),
    history,
    library,
    http.post('/api/agents/:agentId/stop', () =>
      apiError(500, 'INTERNAL', 'Internal error'),
    ),
  ),
  play: pressButton(() => text('agents.header.stop')),
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
