import preview from '#.storybook/preview';

import { Label } from '@ui/elements/label';
import { Switch } from '@ui/elements/switch';

const meta = preview.meta({
  title: 'Components/Choice/Switch',
  component: Switch,
  args: { defaultChecked: false },
  parameters: {
    docs: {
      description: {
        component:
          'On or off with a label. A switch that saves by itself is `SavingSwitch`. Space and Enter toggle it.',
      },
    },
  },
  render: (args) => (
    <Label>
      <Switch {...args} />
      Enabled
    </Label>
  ),
});

export const Off = meta.story();
export const On = meta.story({ args: { defaultChecked: true } });
export const Disabled = meta.story({ args: { disabled: true } });

export const DisabledOn = meta.story({
  args: { disabled: true, defaultChecked: true },
});
