import preview from '#.storybook/preview';
import { ArchiveIcon } from 'lucide-react';
import { fn } from 'storybook/test';

import {
  ChatHistoryButton,
  ChatHistoryEmpty,
  ChatHistoryError,
  ChatHistoryGroup,
  ChatSidebar,
  SidebarNavigation,
} from '@ui/elements/chat-sidebar';
import { SidebarProvider } from '@ui/elements/sidebar';
import { SidebarMenuItem } from '@ui/elements/sidebar-menu';

const meta = preview.meta({
  title: 'Blocks/Chat list/Chat sidebar',
  component: ChatSidebar,
  args: {
    newChat: { onClick: fn(), children: 'New chat' },
    shortcut: 'Ctrl Shift O',
    navigation: (
      <SidebarNavigation Icon={ArchiveIcon} label="Archive" isActive={false} />
    ),
    'aria-label': 'Chat history',
    children: (
      <ChatHistoryGroup heading="Today" emptyLabel="No conversations">
        {[
          <SidebarMenuItem key="1">
            <ChatHistoryButton isActive>
              Payment errors after the release
            </ChatHistoryButton>
          </SidebarMenuItem>,
          <SidebarMenuItem key="2">
            <ChatHistoryButton origin="fork">
              A branch of the same conversation
            </ChatHistoryButton>
          </SidebarMenuItem>,
          <SidebarMenuItem key="3">
            <ChatHistoryButton origin="import">
              An imported conversation with a title too long for one row
            </ChatHistoryButton>
          </SidebarMenuItem>,
        ]}
      </ChatHistoryGroup>
    ),
  },
  decorators: [
    (Story) => (
      <SidebarProvider className="contents">
        <div className="flex h-[30rem] w-72 flex-col bg-sidebar">
          <Story />
        </div>
      </SidebarProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `The column of "Chats": "New chat", the screens of the section, then the history.

- The history is a \`nav\` named "Chat history"; the open conversation and the open screen have \`aria-current="page"\`.
- A row says it is a branch or was imported in words as well as by the icon.
- The shortcut beside "New chat" is for the eye and stands only where a keyboard is likely.`,
      },
    },
  },
});

export const Filled = meta.story();

export const Empty = meta.story({
  args: {
    children: (
      <ChatHistoryEmpty
        title="No conversations yet"
        hint="Your chats will appear here."
      />
    ),
  },
});

export const LoadError = meta.story({
  args: {
    children: (
      <ChatHistoryError
        message="The conversations did not load."
        retry="Try again"
        onRetry={fn()}
      />
    ),
  },
});
