import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import { MyMemoryTable } from '@ui/features/account/my-memory-table';
import { uses } from '../handlers';

import { inSection } from './section-frame';

const records = [
  {
    id: '66666666-6666-4666-8666-666666666666',
    description: 'Where the payment logs are',
    text: 'The payment logs are in the index billing-api-*.',
    deleted: false,
    updatedAt: '2026-11-20T14:32:00.000Z',
  },
];

const meta = preview.meta({
  title: 'Blocks/Account/My memory table',
  component: MyMemoryTable,
  args: { threadId: null },
  decorators: [inSection],
  parameters: {
    docs: {
      description: {
        component:
          'What agents remember about the user: the records with their history, each of which the user can delete or bring back.',
      },
    },
  },
  ...uses(http.get('/api/memory', () => HttpResponse.json({ records }))),
});

export const Filled = meta.story();

export const Empty = meta.story({
  tags: ['!autodocs'],
  ...uses(http.get('/api/memory', () => HttpResponse.json({ records: [] }))),
});
