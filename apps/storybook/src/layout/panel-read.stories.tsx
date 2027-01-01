import preview from '#.storybook/preview';

import { PanelReadError, TabError } from '@ui/elements/panel-read';

const meta = preview.meta({
  title: 'Components/Loading and errors/Panel read',
  component: PanelReadError,
  args: { text: "Couldn't load the document.", onRetry: () => undefined },
  parameters: {
    docs: {
      description: {
        component: `A document or a record in a panel could not be read.

- At the top of its place for a part of a tab.
- In the middle of the tab, announced as a status, when the whole tab failed.
- A skeleton of a panel waits 150 ms before it shows, so a quick read does not flash.`,
      },
    },
  },
});

export const InPlace = meta.story();

export const WholeTab = meta.story({
  render: (args) => (
    <div className="flex h-64 flex-col">
      <TabError {...args} />
    </div>
  ),
});
