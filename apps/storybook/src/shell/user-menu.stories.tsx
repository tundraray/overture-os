import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { screen, userEvent } from 'storybook/test';

import {
  JIRA_CONNECTION,
  SENTRY_CONNECTION,
} from '@overture-os/contracts/testing';

import { UserMenu } from '@ui/features/shell/user-menu';
import { InShell } from '../environments';
import { uses } from '../handlers';
import { startingWith, text } from '../testing/play';

const open = async () => {
  await userEvent.click(
    await screen.findByRole('button', {
      name: startingWith(
        text('shell.userMenu.label', { named: 'no', name: '', toConnect: 0 }),
      ),
    }),
  );
};

const spend = http.get('/api/spend', () =>
  HttpResponse.json({ month: '2026-11', costUsd: 12.4 }),
);

const meta = preview.meta({
  title: 'Blocks/App shell/User menu',
  component: UserMenu,
  args: {
    triggerClassName:
      'flex size-8 items-center justify-center rounded-md hover:bg-state-hover',
  },
  decorators: [
    (Story) => (
      <InShell>
        <div className="flex h-[30rem] items-end p-4">
          <Story />
        </div>
      </InShell>
    ),
  ],
  play: open,
  parameters: {
    docs: {
      description: {
        component: `The menu under the avatar at the bottom of the rail: who is signed in, the month's spend, "My access", the colour mode and theme, the shortcuts and "Sign out".

- The button is named "User menu {name}", with ", to connect: {count}" while some servers are not connected. A dot on the avatar says some servers are not connected, and "My access" shows how many.
- The mode is a radio group of Light, Dark and System; a choice applies at once.
- Esc closes the menu and returns focus to the avatar.`,
      },
    },
  },
  ...uses(spend),
});

export const Open = meta.story();

export const ServersToConnect = meta.story({
  tags: ['!autodocs'],
  ...uses(
    spend,
    http.get('/api/mcp/connections', () =>
      HttpResponse.json([SENTRY_CONNECTION, JIRA_CONNECTION]),
    ),
  ),
});
