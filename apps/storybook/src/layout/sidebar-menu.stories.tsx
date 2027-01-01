import preview from '#.storybook/preview';
import { MessageSquareIcon, MoreHorizontalIcon } from 'lucide-react';

import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@ui/elements/sidebar-menu';

const meta = preview.meta({
  title: 'Components/Navigation/Sidebar menu',
  component: SidebarMenu,
  parameters: {
    docs: {
      description: {
        component: `The rows of the sidebar: a group with its heading, rows and the action of a row.

- The open row is marked and keeps its fill under the pointer.
- A row's action shows on hover and on focus inside the row, and always on a narrow screen. It is its own Tab stop with its own name.`,
      },
    },
  },
  render: () => (
    <div className="flex h-72 w-64 flex-col bg-sidebar">
      <SidebarHeader>
        <span className="px-2 text-ui font-medium">Chats</span>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Today</SidebarGroupLabel>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton isActive aria-current="page">
                <MessageSquareIcon aria-hidden />
                <span>Checkout is slow</span>
              </SidebarMenuButton>
              <SidebarMenuAction showOnHover aria-label="Actions for the chat">
                <MoreHorizontalIcon aria-hidden />
              </SidebarMenuAction>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton>
                <MessageSquareIcon aria-hidden />
                <span>
                  A very long title of a conversation that is cut at the end
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton disabled>
                <MessageSquareIcon aria-hidden />
                <span>Unavailable</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
    </div>
  ),
});

export const Default = meta.story();
