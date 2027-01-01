import preview from '#.storybook/preview';
import { delay, http, HttpResponse, type RequestHandler } from 'msw';

import { fixtureId } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { MemoryPage } from '@ui/features/library/memory-page';
import { WebShell } from '../environments';

import { DEEP_AGENT, detailOf, recordReads } from './data';

const RECORD = detailOf(DEEP_AGENT);
const PATH = `/library/${DEEP_AGENT.id}/memory`;

const RECORDS = [
  {
    id: fixtureId(70),
    description: 'Where the payment errors are logged',
    text: 'The payment service writes its errors to the index payments-prod.',
    deleted: false,
    updatedAt: '2026-12-20T09:30:00.000Z',
  },
  {
    id: fixtureId(71),
    description:
      'Which page of the documentation describes the retries of a payment and who owns it',
    text: 'The page "Retries" in the space PAY; the owner is the payments team.',
    deleted: false,
    updatedAt: '2026-12-02T16:00:00.000Z',
  },
  {
    id: fixtureId(72),
    description: 'The old dashboard of the gateway',
    text: 'Gateway dashboard, closed in November.',
    deleted: true,
    updatedAt: '2026-11-28T11:00:00.000Z',
  },
];

const memory = (body: () => Response | Promise<Response>) =>
  http.get(`/api/library/${DEEP_AGENT.id}/memory`, body);

const reads = (...more: RequestHandler[]) => recordReads(RECORD, ...more);

const meta = preview.meta({
  title: 'Blocks/Library/Memory page',
  component: MemoryPage,
  args: { id: DEEP_AGENT.id, variant: 'library' },
  render: () => <WebShell path={PATH} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'What a deep agent with self-learning remembered about the viewer, at /library/{id}/memory: each record can be read, opened with its history and deleted. When self-learning is off the page says so above the records. A memory that is closed to the viewer reads "not found".',
      },
    },
  },
  ...reads(
    memory(() => HttpResponse.json({ selfLearning: true, records: RECORDS })),
  ),
});

export const Records = meta.story();

export const SelfLearningOff = meta.story({
  tags: ['!autodocs'],
  ...reads(
    memory(() => HttpResponse.json({ selfLearning: false, records: RECORDS })),
  ),
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  ...reads(
    memory(() => HttpResponse.json({ selfLearning: true, records: [] })),
  ),
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...reads(
    memory(async () => {
      await delay('infinite');
      return HttpResponse.json({ selfLearning: true, records: [] });
    }),
  ),
});

export const Failed = meta.story({
  tags: ['!autodocs'],
  ...reads(memory(() => apiError(500, 'INTERNAL', 'Database is unavailable'))),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
