import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import { SelfLearningSettingsForm } from '@/features/admin/library/self-learning-settings-form';
import { apiError } from '@/test/api-error';
import { selfLearningSettings } from '@/test/fixtures';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { startingWith, text } from '../testing/play';

import { failsToLoad, neverLoads } from './data';

const settings = '/api/admin/self-learning/settings';

const withQdrant = http.get(settings, () =>
  HttpResponse.json({
    ...selfLearningSettings(),
    nightlyReview: true,
    lastReviewStartedAt: '2026-12-30T00:00:00.000Z',
    vectorStore: {
      store: 'qdrant',
      qdrant: {
        url: 'http://qdrant.corp.example:6333',
        apiKeySet: true,
        apiKeyLast4: 'k9Lm',
      },
    },
  }),
);

const meta = preview.meta({
  title: 'Blocks/Admin settings/Self learning settings form',
  component: SelfLearningSettingsForm,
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
        component: `Self-learning of deep agents: memory, the vector store, the bounds of a training and the nightly review, saved by one "Save".

- Another store or another Qdrant address warns that vectors are not moved.
- The Qdrant key is write-only: only its last four characters are shown.
- "Run now" starts a review at once, whatever the switch says, and needs no "Save". It is disabled while the request runs.
- The switch is changed with the form, not at once.`,
      },
    },
  },
});

export const Postgres = meta.story();

export const Qdrant = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(withQdrant);
  },
});

export const StoreChanged = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('radio', {
        name: startingWith(
          text('admin.library.selfLearning.vectorStoreQdrant'),
        ),
      }),
    );
  },
});

export const ReviewRefused = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post('/api/admin/self-learning/review', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('admin.library.selfLearning.runNow'),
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
