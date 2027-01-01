import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import { RunningAgentsSettingsForm } from '@/features/admin/library/running-agents-settings-form';
import { runningAgentsSettings } from '@/test/fixtures';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { failsToLoad, neverLoads } from './data';

const settings = '/api/admin/settings/running-agents';
const answer = () => HttpResponse.json(runningAgentsSettings());

const meta = preview.meta({
  title: 'Blocks/Admin settings/Running agents settings form',
  component: RunningAgentsSettingsForm,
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
          'How many agents of one user work at once; 0 means no limit. An agent over the limit does not fail: it waits for a free place.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(http.get(settings, answer), http.put(settings, answer));
  },
});

export const Filled = meta.story();

export const Invalid = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    const field = await canvas.findByLabelText(
      text('admin.library.runningAgents.perUser'),
    );

    await userEvent.clear(field);
    await userEvent.type(field, '-1');

    await userEvent.click(
      canvas.getByRole('button', {
        name: text('admin.library.runningAgents.save'),
      }),
    );
  },
});

export const Saved = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    const field = await canvas.findByLabelText(
      text('admin.library.runningAgents.perUser'),
    );

    await userEvent.clear(field);
    await userEvent.type(field, '8');

    await userEvent.click(
      canvas.getByRole('button', {
        name: text('admin.library.runningAgents.save'),
      }),
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...neverLoads(settings),
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  ...failsToLoad(settings),
});
