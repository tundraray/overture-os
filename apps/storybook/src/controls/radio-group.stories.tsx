import preview from '#.storybook/preview';

import { Label } from '@ui/elements/label';
import { RadioGroup, RadioGroupItem } from '@ui/elements/radio-group';

const OPTIONS = [
  { value: 'all', label: 'Every change' },
  { value: 'mine', label: 'Only what concerns me' },
  { value: 'none', label: 'Nothing' },
];

const meta = preview.meta({
  title: 'Components/Choice/Radio group',
  component: RadioGroup,
  args: { defaultValue: 'mine', 'aria-label': 'Notifications' },
  parameters: {
    docs: {
      description: {
        component:
          'One of a few choices, all visible. The group has a name. It is one Tab stop: arrows move to the next choice and pick it, Space picks the focused one.',
      },
    },
  },
  render: (args) => (
    <RadioGroup {...args}>
      {OPTIONS.map((option) => (
        <Label key={option.value} className="font-normal">
          <RadioGroupItem value={option.value} />
          {option.label}
        </Label>
      ))}
    </RadioGroup>
  ),
});

export const Chosen = meta.story();
export const NothingChosen = meta.story({ args: { defaultValue: undefined } });
export const Disabled = meta.story({ args: { disabled: true } });
