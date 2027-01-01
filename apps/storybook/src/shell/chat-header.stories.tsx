import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import {
  conversationView,
  threadSummary,
} from '@overture-os/contracts/testing';

import { ChatHeader } from '@ui/features/shell/chat-header';
import { InConversation } from '../environments';
import { conversationHandlers, uses } from '../handlers';

import { list, ROWS } from './data';

const plain = conversationView();

const fromTask = conversationView({
  thread: threadSummary({ id: 't1', forkCount: 2 }),
  trackerTask: {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Night check of the payment service',
  },
});

const meta = preview.meta({
  title: 'Blocks/Chat header/Chat header',
  component: ChatHeader,
  args: { placeView: 'shown', workspaceOpen: false, onToggleWorkspace: fn() },
  decorators: [
    (Story) => (
      <InConversation threadId="t1">
        <Story />
      </InConversation>
    ),
  ],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The header over the page: the title of the conversation or of the screen, what the conversation belongs to (project, task, branches) and the buttons of search in the conversation and of the side panel.

- The title of a new chat is empty, of an opening one a placeholder, of a missing one nothing.
- A link to the task or the project is named in full and shows its whole text in the tooltip; below 640 px only the icon stands.
- Below 768 px "Menu", the notifications bell and "New chat" move here.`,
      },
    },
  },
  ...uses(list(ROWS), ...conversationHandlers(plain)),
});

export const Conversation = meta.story();

export const PanelOpen = meta.story({ args: { workspaceOpen: true } });

export const FromATaskWithBranches = meta.story({
  tags: ['!autodocs'],
  ...uses(list(ROWS), ...conversationHandlers(fromTask)),
});

export const NarrowScreen = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  ...uses(list(ROWS), ...conversationHandlers(fromTask)),
});
