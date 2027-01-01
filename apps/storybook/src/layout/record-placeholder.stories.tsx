import preview from '#.storybook/preview';

import { ShellHeader } from '@ui/elements/sidebar';
import { PageHeaderSlot, PageHeaderSlotProvider } from '@ui/shared/page-header';
import { RecordPlaceholder } from '@ui/shared/record-placeholder';

const meta = preview.meta({
  title: 'Components/Loading and errors/Record placeholder',
  component: RecordPlaceholder,
  args: {
    section: 'users',
    resource: { status: 'loading', reload: () => undefined },
    loadFailed: "Couldn't load the user.",
  },
  parameters: {
    docs: {
      description: {
        component:
          "A record page of the admin panel until its record is read: the section's title over the table's loading or load error.",
      },
    },
  },
  decorators: [
    (Story) => (
      <PageHeaderSlotProvider>
        <ShellHeader>
          <PageHeaderSlot />
        </ShellHeader>
        <Story />
      </PageHeaderSlotProvider>
    ),
  ],
});

export const Loading = meta.story();

export const Failed = meta.story({
  args: { resource: { status: 'error', reload: () => undefined } },
});
