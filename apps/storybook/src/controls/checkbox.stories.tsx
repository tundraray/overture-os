import preview from '#.storybook/preview';

import { Checkbox } from '@ui/elements/checkbox';
import { Label } from '@ui/elements/label';

const meta = preview.meta({
  title: 'Components/Choice/Checkbox',
  component: Checkbox,
  args: { defaultChecked: false },
  parameters: {
    docs: {
      description: {
        component:
          'A yes or no that takes effect with the form it stands in; a setting that is saved at once is a switch. It always has a visible label or an accessible name, and Space toggles it.',
      },
    },
  },
  render: (args) => (
    <Label>
      <Checkbox {...args} />
      Send me a copy
    </Label>
  ),
});

export const Unchecked = meta.story();
export const Checked = meta.story({ args: { defaultChecked: true } });
export const Indeterminate = meta.story({ args: { indeterminate: true } });
export const Disabled = meta.story({ args: { disabled: true } });

export const DisabledChecked = meta.story({
  args: { disabled: true, defaultChecked: true },
});

export const Invalid = meta.story({ args: { 'aria-invalid': true } });
