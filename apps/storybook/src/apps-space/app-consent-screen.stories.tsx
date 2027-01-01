import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { fn } from 'storybook/test';

import { fixtureId } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { AppConsentScreen } from '@ui/features/apps/app-consent-screen';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { APP, DASHBOARD, othersRecord } from './data';

const consent = `/api/apps/${APP}/consent`;

const meta = preview.meta({
  title: 'Blocks/Generated apps/App consent screen',
  component: AppConsentScreen,
  args: { record: othersRecord(DASHBOARD, false), onGiven: fn() },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'What a colleague’s app will do under the viewer’s rights, asked before its first call, for the open version. One’s own app and the app of a shipped plugin never show it. Its rules of text, keyboard, focus and announcements stand with the app’s screen.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(http.post(consent, () => HttpResponse.json({ consented: true })));
  },
});

export const Asking = meta.story();

export const OpenToRole = meta.story({
  args: {
    record: {
      ...othersRecord(DASHBOARD, false),
      name: 'Errors and reviews of the payment services of every region for the on-call engineers',
      audience: {
        roles: [{ id: fixtureId(80), name: 'On-call engineers', member: true }],
      },
    },
  },
});

export const Declined = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole('button', { name: text('apps.consent.decline') }),
    );
  },
});

export const Saving = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post(consent, async () => {
        await delay('infinite');
        return HttpResponse.json({ consented: true });
      }),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole('button', { name: text('apps.consent.confirm') }),
    );
  },
});

export const SaveFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post(consent, () => apiError(500, 'INTERNAL_ERROR', 'Server error')),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole('button', { name: text('apps.consent.confirm') }),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
