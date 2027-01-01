import preview from '#.storybook/preview';
import { FileTextIcon } from 'lucide-react';

import { Chip } from '@ui/elements/chip';

const meta = preview.meta({
  title: 'Components/Status/Chip',
  component: Chip,
  args: { icon: FileTextIcon, name: 'Incident review' },
  parameters: {
    docs: {
      description: {
        component: `Something attached to a message: a record, an open document or a mention. It keeps the remove button while the message can still be changed; a sent one has none.

- The name is cut at the end; the detail after it (a plugin, a version) is never cut.
- The chip is a group named by its name. The remove button is named "Remove: {name}".`,
      },
    },
  },
});

export const Sent = meta.story();

export const Removable = meta.story({ args: { onRemove: () => undefined } });

export const WithDetail = meta.story({
  args: { detail: 'v3', onRemove: () => undefined },
});

export const LongName = meta.story({
  args: {
    name: 'Review of the checkout outage of the third week of November and what follows from it',
    detail: 'v12',
    onRemove: () => undefined,
  },
  render: (args) => (
    <div className="w-72">
      <Chip {...args} />
    </div>
  ),
});
