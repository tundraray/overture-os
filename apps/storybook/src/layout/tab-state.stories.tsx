import preview from '#.storybook/preview';

import { Button } from '@ui/elements/button';
import {
  TabClosed,
  TabLoading,
  TabReloadError,
  TabState,
} from '@ui/elements/tab-state';

const read = {
  data: undefined,
  error: undefined,
  reload: () => undefined,
};

const meta = preview.meta({
  title: 'Components/Loading and errors/Tab state',
  component: TabState<string>,
  args: {
    resource: { ...read, status: 'ready', data: 'The text of the document' },
    gone: 'document',
    isNotFound: () => false,
    onClose: () => undefined,
    children: (item: string) => <p className="text-ui">{item}</p>,
  },
  parameters: {
    docs: {
      description: {
        component: `The states of every tab that shows one item: loading, gone, failed and ready.

- Loading: a screen reader hears the loading text at once; the skeleton shows after 150 ms.
- Gone (not found): "This {item} no longer exists" with "Close tab", announced as a status.
- Failed: "Try again" reads the item again, announced as a status.
- A failed re-read keeps what is shown and puts one line above it.`,
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="flex min-h-64 flex-col">
        <Story />
      </div>
    ),
  ],
});

export const Ready = meta.story();

export const Loading = meta.story({
  args: { resource: { ...read, status: 'loading' } },
});

export const LoadingWithItsOwnText = meta.story({
  render: () => <TabLoading label="Loading the report" />,
});

export const Gone = meta.story({
  args: { resource: { ...read, status: 'ready', data: null } },
});

export const Failed = meta.story({
  args: { resource: { ...read, status: 'error' } },
});

export const ClosedWithAction = meta.story({
  render: () => (
    <TabClosed text="The file didn't open." onClose={() => undefined}>
      <Button variant="outline" size="sm">
        Download
      </Button>
    </TabClosed>
  ),
});

export const ReloadFailed = meta.story({
  render: () => (
    <div className="flex flex-col gap-3">
      <TabReloadError onRetry={() => undefined} />
      <p className="text-ui">The text read before the failure stays.</p>
    </div>
  ),
});
