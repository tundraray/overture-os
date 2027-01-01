import preview from '#.storybook/preview';
import { screen, userEvent } from 'storybook/test';

import { conversationView } from '@overture-os/contracts/testing';

import { WebShell } from '../environments';
import { conversationHandlers, signedIn, uses, usesAfter } from '../handlers';
import { openOverview } from '../testing/conversation-list';
import { startingWith, text } from '../testing/play';

import { list, TALK } from './data';

const view = conversationView({ entries: TALK });
const conversation = uses(list(), ...conversationHandlers(view));
const narrow = { viewport: { value: 'mobile2' } };

const meta = preview.meta({
  title: 'Blocks/App shell/Web chat shell',
  component: WebShell,
  args: { path: '/' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The whole Web app: the rail of sections, the list of conversations, the conversation with its header and the side panel.

- The rail, the list and the panel are separate regions; the panel is closed until the user opens it and keeps its tabs for each conversation.
- Below 768 px the rail and the list are a drawer under the "Menu" button, and the panel takes the screen.
- Ctrl/⌘+K opens the command palette and Ctrl/⌘+/ the list of shortcuts from anywhere.`,
      },
    },
  },
  ...uses(list()),
});

export const NewChat = meta.story();

export const OpenConversation = meta.story({
  args: { path: '/chat/t1' },
  tags: ['!autodocs'],
  ...conversation,
});

export const ConversationWithPanel = meta.story({
  args: { path: '/chat/t1' },
  tags: ['!autodocs'],
  ...usesAfter(openOverview, list(), ...conversationHandlers(view)),
});

export const AdminUser = meta.story({
  tags: ['!autodocs'],
  ...uses(list(), signedIn({ isAdmin: true })),
});

export const NarrowScreen = meta.story({
  args: { path: '/chat/t1' },
  tags: ['!autodocs'],
  globals: narrow,
  ...conversation,
});

export const NarrowScreenDrawer = meta.story({
  args: { path: '/chat/t1' },
  tags: ['!autodocs'],
  globals: narrow,
  ...conversation,
  play: async () => {
    await userEvent.click(
      await screen.findByRole('button', {
        name: startingWith(text('shell.header.menu')),
      }),
    );
  },
});
