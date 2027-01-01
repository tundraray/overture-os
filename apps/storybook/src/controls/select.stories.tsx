import preview from '#.storybook/preview';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/elements/select';

const ITEMS = [
  { value: 'day', label: 'Every day' },
  { value: 'week', label: 'Every week' },
  { value: 'month', label: 'Every month' },
];

type DemoProps = {
  value?: string;
  size?: 'default' | 'sm';
  disabled?: boolean;
  invalid?: boolean;
  open?: boolean;
};

function Demo({ value, size, disabled, invalid, open }: DemoProps) {
  return (
    <Select
      items={ITEMS}
      defaultValue={value ?? null}
      disabled={disabled}
      defaultOpen={open}
    >
      <SelectTrigger
        size={size}
        aria-label="Repeat"
        aria-invalid={invalid}
        className="w-56"
      >
        <SelectValue placeholder="Choose a period" />
      </SelectTrigger>
      <SelectContent>
        {ITEMS.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const meta = preview.meta({
  title: 'Components/Choice/Select',
  parameters: {
    docs: {
      description: {
        component:
          'One of a list of choices in a field. Enter, Space or an arrow opens the list, arrows move, typing jumps to a choice, Enter picks, Esc closes; focus returns to the field. A long list that needs a search is a combobox. Below 768 px the list is a bottom sheet.',
      },
    },
  },
});

export const Chosen = meta.story({ render: () => <Demo value="week" /> });
export const Empty = meta.story({ render: () => <Demo /> });
export const Small = meta.story({
  render: () => <Demo value="day" size="sm" />,
});
export const Disabled = meta.story({
  render: () => <Demo value="day" disabled />,
});
export const Invalid = meta.story({ render: () => <Demo invalid /> });

export const Open = meta.story({
  tags: ['!autodocs'],
  render: () => <Demo value="week" open />,
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  render: () => <Demo value="week" open />,
});
