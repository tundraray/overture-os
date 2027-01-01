import preview from '#.storybook/preview';

import { memoryApi } from '@overture-os/client';
import type { MemoryRecordView } from '@overture-os/contracts';

import { MemoryTable } from '@ui/shared/memory-table';
import { ShellServicesProvider } from '@ui/testing/shell-services';

import { memoryHistoryHandler } from './memory';

const RECORDS: MemoryRecordView[] = [
  {
    id: '66666666-6666-4666-8666-666666666666',
    description: 'Where the payment logs are',
    text: 'The payment logs are in the index billing-api-*.',
    deleted: false,
    updatedAt: '2026-11-20T14:32:00.000Z',
  },
  {
    id: '77777777-7777-4777-8777-777777777777',
    description:
      'Who approves a refund over the limit and how long the approval usually takes',
    text: 'The finance lead, within a day.',
    deleted: false,
    updatedAt: '2026-11-18T09:00:00.000Z',
  },
  {
    id: '88888888-8888-4888-8888-888888888888',
    description: 'The old address of the dashboard',
    text: '',
    deleted: true,
    updatedAt: '2026-11-10T09:00:00.000Z',
  },
];

const ready = (records: MemoryRecordView[]) => ({
  status: 'ready' as const,
  data: { records },
  error: undefined,
  reload: () => undefined,
});

const meta = preview.meta({
  title: 'Blocks/Library/Memory table',
  component: MemoryTable,
  args: {
    caption: 'My memory',
    memory: ready(RECORDS),
    empty: { title: 'Nothing is remembered yet' },
    remove: () => Promise.resolve(),
    history: memoryApi.memoryHistory,
    revert: memoryApi.revertMemory,
    author: 'you',
  },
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
          'The memory records of an agent or of the person, newest change first, each row opening its text. A record the agent deleted stays, muted and marked “Deleted”, so it can be brought back from its history. “Delete” asks first; after it focus goes to the next row’s menu, and a refusal stays in the open question. When the history closes, focus returns to the row’s “⋯”.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(memoryHistoryHandler);
  },
});

export const Records = meta.story();

export const Loading = meta.story({
  args: {
    memory: { ...ready([]), status: 'loading', data: undefined },
  },
});

export const Empty = meta.story({ args: { memory: ready([]) } });

export const Failed = meta.story({
  args: {
    memory: {
      ...ready([]),
      status: 'error',
      data: undefined,
      error: new Error('no answer'),
    },
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
