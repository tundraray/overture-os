import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { PLAIN_MY_MODEL } from '@overture-os/contracts/testing';

import { ModelsSection } from '@ui/features/account/models-section';
import { uses } from '../handlers';

import { inSection } from './section-frame';

const model = (name: string, more: object = {}) => ({
  ...PLAIN_MY_MODEL,
  model: `anthropic/${name}`,
  name,
  unavailableReason: null,
  spentUsd: 3.2,
  quotaUsd: 20,
  remainingUsd: 16.8,
  exhausted: false,
  ...more,
});

const meta = preview.meta({
  title: 'Blocks/Account/Models section',
  component: ModelsSection,
  decorators: [inSection],
  parameters: {
    docs: {
      description: {
        component:
          "The models the user may choose, with this month's spend, quota and remainder. The month is named; an exhausted quota and an unavailable model say why in words.",
      },
    },
  },
  ...uses(
    http.get('/api/access/models', () =>
      HttpResponse.json({
        month: '2026-11',
        models: [
          model('claude-haiku-4-5'),
          model('claude-sonnet-5', {
            spentUsd: 20,
            remainingUsd: 0,
            exhausted: true,
          }),
        ],
        startModel: 'anthropic/claude-haiku-4-5',
      }),
    ),
  ),
});

export const Filled = meta.story();

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...uses(http.get('/api/access/models', () => delay('infinite'))),
});

export const LoadError = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.get(
      '/api/access/models',
      () => new HttpResponse(null, { status: 500 }),
    ),
  ),
});

export const NarrowScreen = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
