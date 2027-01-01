import preview from '#.storybook/preview';
import { screen, userEvent } from 'storybook/test';

import { conversationView } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { conversationHandlers, uses } from '../handlers';
import { text } from '../testing/play';

import { TALK } from './data';

const meta = preview.meta({
  title: 'Blocks/Chat messages/Ask aside',
  render: () => <Conversation threadId="t1" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `"Ask aside" under an answer and over a selected piece of it: a branch of the conversation opens beside, with the piece quoted, so the question does not clutter the main one.

- It is offered where the conversation can be branched, and on answers without tool calls.
- The button is named by its tooltip and is disabled while the branch is being made.`,
      },
    },
  },
  ...uses(...conversationHandlers(conversationView({ entries: TALK }))),
});

export const UnderAnAnswer = meta.story({
  play: async () => {
    await userEvent.hover(
      await screen.findByRole(
        'button',
        { name: text('chat.aside.ask') },
        { timeout: 5000 },
      ),
    );
  },
});
