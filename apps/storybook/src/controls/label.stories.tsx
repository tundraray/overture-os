import preview from '#.storybook/preview';

import { Input } from '@ui/elements/input';
import { Label } from '@ui/elements/label';

const meta = preview.meta({
  title: 'Components/Forms/Label',
  component: Label,
  args: { children: 'Name' },
  parameters: {
    docs: {
      description: {
        component:
          'The name of a field, tied to it by `htmlFor` or by holding it: a noun with a capital letter and no colon. A press on it reaches the field.',
      },
    },
  },
  render: (args) => (
    <div className="flex max-w-sm flex-col gap-2">
      <Label {...args} htmlFor="story-label" />
      <Input id="story-label" />
    </div>
  ),
});

export const Default = meta.story();
