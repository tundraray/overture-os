import preview from '#.storybook/preview';

import { NoServers, serversLink } from '@/features/admin/levels/no-servers';

const meta = preview.meta({
  title: 'Blocks/Admin servers/No servers',
  component: NoServers,
  args: {
    title: 'No servers yet',
    hint: <>Register a server in {serversLink('"MCP servers"')}</>,
  },
  parameters: {
    docs: {
      description: {
        component:
          'What an access editor shows while no MCP server is registered. The action is a link inside the hint.',
      },
    },
  },
});

export const Default = meta.story({});
