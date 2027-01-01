import preview from '#.storybook/preview';
import { fn, screen, userEvent } from 'storybook/test';

import { SidebarProvider } from '@ui/elements/sidebar';
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@ui/elements/sidebar-menu';
import { ImportThreadAction } from '@ui/features/shell/history/import-thread';
import { text } from '../testing/play';

const meta = preview.meta({
  title: 'Blocks/Chat list/Import thread',
  component: ImportThreadAction,
  args: { onClick: fn() },
  decorators: [
    (Story) => (
      <SidebarProvider className="contents">
        <div className="w-72 bg-sidebar p-2">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton>New chat</SidebarMenuButton>
              <Story />
            </SidebarMenuItem>
          </SidebarMenu>
        </div>
      </SidebarProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `"Import conversation from file", beside "New chat" and in the command palette.

- Only JSON files. A file over the size limit is refused before it is sent.
- While the server takes the file a notice with a spinner stands at the bottom; a refusal replaces it with the reason. The imported conversation opens.`,
      },
    },
  },
});

export const Button = meta.story({
  play: async () => {
    await userEvent.hover(
      await screen.findByRole('button', { name: text('shell.import.action') }),
    );
  },
});
