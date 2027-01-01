import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import { RecordDetailSchema } from '@overture-os/contracts';

import { AppPreview } from '@ui/features/apps/app-preview';
import { ShellServicesProvider } from '@ui/testing/shell-services';

import { APP, appSummary, DASHBOARD } from './data';

const meta = preview.meta({
  title: 'Blocks/Generated apps/App preview',
  component: AppPreview,
  args: { source: { program: DASHBOARD } },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="max-w-3xl">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The app as it grows while the chat writes its program, inside the compact card of the app, which limits its height. A new block arrives at the bottom in one frame; a line with an error is not drawn and does not break the rest. No query or action runs: blocks with data are still skeletons, controls are disabled, and the preview is neither focused nor read by a screen reader. An edit’s preview is the current program with the patch written so far.',
      },
    },
  },
});

export const BeingWritten = meta.story({
  args: {
    source: {
      program: DASHBOARD.split('\n').slice(0, 7).join('\n'),
    },
  },
});

export const Whole = meta.story();

export const EditOfAnApp = meta.story({
  tags: ['!autodocs'],
  args: {
    source: {
      appId: APP,
      patch:
        'note = Text("Figures for the last day.")\nroot = App("Payment errors", [note, count, chart])',
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(`/api/library/${APP}`, () =>
        HttpResponse.json(
          RecordDetailSchema.parse({
            ...appSummary(),
            content: { program: DASHBOARD, functions: [], actions: [] },
          }),
        ),
      ),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
