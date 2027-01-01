import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import {
  JIRA_CONNECTION,
  SENTRY_CONNECTION,
} from '@overture-os/contracts/testing';

import { AccountScreen } from '@ui/features/account/account-screen';
import { WebShell } from '../environments';
import { uses } from '../handlers';

import { list } from './data';

const meta = preview.meta({
  title: 'Blocks/Account/Account screen',
  component: AccountScreen,
  render: () => <WebShell path="/account" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `"My access", opened from the user menu: connections to services, models with their quotas, what agents remember, password, the assistant's name, theme, language and notifications.

- Each section is a region with an \`h2\`. An address that names a section moves focus to it and scrolls there; otherwise focus is on the page's title.
- A choice saves at once and is announced; there is no "Save" for the page.`,
      },
    },
  },
  ...uses(
    list(),
    http.get('/api/mcp/connections', () =>
      HttpResponse.json([SENTRY_CONNECTION, JIRA_CONNECTION]),
    ),
    http.get('/api/memory', () => HttpResponse.json({ records: [] })),
  ),
});

export const Screen = meta.story();

export const NarrowScreen = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
