import preview from '#.storybook/preview';

import {
  conversationView,
  threadSummary,
} from '@overture-os/contracts/testing';

import { LostServer } from '../environments';
import { cliView, onComputer, READY } from '../feed/cli';
import { conversationHandlers, uses } from '../handlers';
import { turnOf } from '../testing/turns';

import { list, TALK } from './data';

const led = cliView(turnOf([]));

const child = cliView(
  turnOf([]),
  {},
  {},
  {
    thread: threadSummary({ id: 't2', title: 'Fix the checkout' }),
  },
);

const meta = preview.meta({
  title: 'Blocks/App shell/Lost server',
  component: LostServer,
  args: { threadId: 't1' },
  decorators: [onComputer(READY, {})],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The Desktop window without the server. A conversation with the user’s own CLI goes on under the connection strip; the rail, the list and the actions of the header are muted and read as disabled. A conversation that needs the server is covered until the connection returns, while one of a CLI in the side panel beside it works.',
      },
    },
  },
  ...uses(list(), ...conversationHandlers(led)),
});

export const CliConversation = meta.story();

export const CliInPanel = meta.story({
  tags: ['!autodocs'],
  args: { tab: { kind: 'beside', threadId: 't2' } },
  ...uses(
    list(),
    ...conversationHandlers(conversationView({ entries: TALK })),
    ...conversationHandlers(child),
  ),
});
