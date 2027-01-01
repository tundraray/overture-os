import preview from '#.storybook/preview';
import { delay, http } from 'msw';
import { fn } from 'storybook/test';

import {
  agentPageView,
  conversationView,
} from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { AgentTab } from '@ui/features/agents/agent-tab';
import { InConversation } from '../environments';
import { reads } from '../handlers';
import { PanelTab } from '../testing/panel-tab';

import { AGENT_ENTRIES, agentHistory } from './agent-data';

const AGENT = { agentId: 'a1', description: 'Collect the logs' };

const view = (status: 'working' | 'completed') =>
  agentPageView({
    agent: { ...AGENT, status },
    entries: AGENT_ENTRIES,
  });

const meta = preview.meta({
  title: 'Blocks/Activities and agent tab/Agent tab',
  component: AgentTab,
  args: { agentId: 'a1', name: 'Collect the logs', onClose: fn() },
  render: (args) => (
    <InConversation threadId="t1">
      <PanelTab>
        <AgentTab {...args} />
      </PanelTab>
    </InConversation>
  ),
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component:
          'A sub-agent’s chat as a tab of the side panel, live while the tab is on screen: the header with its status and control, then the same feed as a conversation with the message field. A deleted or unreadable agent says so and offers to close the tab; a failed read offers “Retry”. A search match opened in this agent’s feed switches a deep agent from “Tasks” back to “Activity”. The feed of the tab announces only while focus is in the panel.',
      },
    },
  },
  ...reads(conversationView(), agentHistory(view('working'))),
});

export const Working = meta.story();

export const Completed = meta.story({
  tags: ['!autodocs'],
  ...reads(conversationView(), agentHistory(view('completed'))),
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView(),
    http.get('/api/agents/:agentId/history', () => delay('infinite')),
  ),
});

export const Gone = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView(),
    http.get('/api/agents/:agentId/history', () =>
      apiError(404, 'AGENT_NOT_FOUND', 'Agent not found'),
    ),
  ),
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView(),
    http.get('/api/agents/:agentId/history', () =>
      apiError(500, 'INTERNAL', 'Internal error'),
    ),
  ),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
