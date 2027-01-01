import preview from '#.storybook/preview';
import { screen, userEvent } from 'storybook/test';

import { conversationView } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { conversationHandlers, uses } from '../handlers';
import { text } from '../testing/play';

import { TALK } from './data';

const meta = preview.meta({
  title: 'Blocks/Chat messages/Branch from here',
  render: () => <Conversation threadId="t1" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          '"Branch from here" on a message of the user and on an answer: a new conversation with the history up to this place. The original stays as it is.',
      },
    },
  },
  ...uses(...conversationHandlers(conversationView({ entries: TALK }))),
});

export const OnAMessage = meta.story({
  play: async () => {
    const [button] = await screen.findAllByRole(
      'button',
      { name: text('chat.branch.fromHere') },
      { timeout: 5000 },
    );

    await userEvent.hover(button!);
  },
});
