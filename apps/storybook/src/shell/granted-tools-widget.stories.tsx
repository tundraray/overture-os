import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { screen, userEvent } from 'storybook/test';

import { conversationView } from '@overture-os/contracts/testing';

import { GrantedToolsWidget } from '@ui/features/shell/workspace/granted-tools-widget';
import { InConversation } from '../environments';
import { conversationHandlers, uses } from '../handlers';
import { text } from '../testing/play';

import { GRANTED } from './overview-data';

const view = conversationView({ grantedTools: GRANTED });
const reads = conversationHandlers(view);
const route = '/api/threads/t1/granted-tools/revoke';

const revoke = async () => {
  await userEvent.click(
    await screen.findByRole(
      'button',
      {
        name: text('shell.panel.overview.revokeName', {
          tool: 'Create a ticket',
          server: 'backoffice',
        }),
      },
      { timeout: 5000 },
    ),
  );
};

const meta = preview.meta({
  title: 'Blocks/Side panel/Granted tools widget',
  component: GrantedToolsWidget,
  args: { widget: { status: 'ready', items: GRANTED } },
  decorators: [
    (Story) => (
      <InConversation threadId="t1">
        <div className="w-80">
          <Story />
        </div>
      </InConversation>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `"Allowed in this conversation": the tools the user allowed without asking again, each with "Revoke".

- "Revoke" acts at once, without a confirmation. It is named "Revoke permission: {tool}, {server}" and is busy while it is on its way.
- A successful revocation is announced once; a failure is an \`alert\` in the row.
- Focus goes to the next row's "Revoke", else the previous one, else the "Overview" tab, also when the row was revoked in another window.`,
      },
    },
  },
  ...uses(...reads),
});

export const Filled = meta.story();

export const Revoking = meta.story({
  tags: ['!autodocs'],
  play: revoke,
  ...uses(
    ...reads,
    http.post(route, () => delay('infinite')),
  ),
});

export const RevokeFailed = meta.story({
  tags: ['!autodocs'],
  play: revoke,
  ...uses(
    ...reads,
    http.post(route, () => new HttpResponse(null, { status: 500 })),
  ),
});
