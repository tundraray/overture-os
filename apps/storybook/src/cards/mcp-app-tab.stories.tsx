import preview from '#.storybook/preview';
import { delay, http } from 'msw';
import { fn } from 'storybook/test';

import { conversationView } from '@overture-os/contracts/testing';

import { McpAppTab } from '@ui/features/chat/mcp-app/mcp-app-tab';
import { InConversation } from '../environments';
import { reads } from '../handlers';
import { toolCall, turnOf } from '../testing/turns';

const VIEW = conversationView({
  entries: turnOf([
    [
      toolCall('c1', 'incident_map', {}, { server: 'grafana' }),
      { resourceUri: 'ui://grafana/incident-map' },
    ],
  ]),
});

const loading = http.post('/api/agents/:agentId/mcp-apps', () =>
  delay('infinite'),
);

const meta = preview.meta({
  title: 'Blocks/Side panel/MCP app tab',
  component: McpAppTab,
  args: {
    app: { source: { kind: 'thread', threadId: 't1' }, callId: 'c1' },
    onClose: fn(),
  },
  render: (args) => (
    <InConversation threadId="t1">
      <div className="flex h-96 flex-col">
        <McpAppTab {...args} />
      </div>
    </InConversation>
  ),
  parameters: {
    docs: {
      description: {
        component:
          'The tab of a server widget: no card and no header, the tab’s name carries them, and the page takes the whole height of the body. Its rules are those of the widget in the feed.',
      },
    },
  },
  ...reads(VIEW, loading),
});

export const Loading = meta.story();

/** The history has no such call with a widget. */
export const Gone = meta.story({
  tags: ['!autodocs'],
  ...reads(conversationView()),
});
