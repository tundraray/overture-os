import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { apiError } from '@/test/api-error';
import { RECORD_NOT_FOUND } from '@/test/fixtures';
import { AppPage } from '@ui/features/apps/app-page';
import { WebShell } from '../environments';

import { APP, appReads, appSummary, dashboard, othersSummary } from './data';

const meta = preview.meta({
  title: 'Blocks/Generated apps/App page',
  component: AppPage,
  args: { id: APP },
  render: () => <WebShell path={`/apps/${APP}`} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The page of an app: its name under “Space”, then the app’s screen in the wide column, always in the current version; the header holds versions and actions, so there is no version row. A deleted, closed or missing app, and a shipped plugin’s app, which has no page of its own, is one “not found” screen. Focus lands on the title of the page.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(...appReads(appSummary()), ...dashboard);
  },
});

export const Own = meta.story();

export const Colleagues = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(...appReads(othersSummary), ...dashboard);
  },
});

export const ColleaguesBeforeConsent = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(...appReads(othersSummary, undefined, false), ...dashboard);
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(`/api/library/${APP}`, async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(`/api/library/${APP}`, () =>
        apiError(500, 'INTERNAL_ERROR', 'Server error'),
      ),
    );
  },
});

export const NotFound = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(`/api/library/${APP}`, () =>
        HttpResponse.json(RECORD_NOT_FOUND, { status: 404 }),
      ),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
