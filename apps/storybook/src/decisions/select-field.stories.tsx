import preview from '#.storybook/preview';
import { useState } from 'react';

import { SelectField } from '@ui/question-form/select-field';

type DemoProps = {
  options: string[];
  initial?: string[];
  multi?: boolean;
  maxSelected?: number;
  disabled?: boolean;
};

function Demo({
  options,
  initial = [],
  multi = false,
  maxSelected,
  disabled = false,
}: DemoProps) {
  const [value, setValue] = useState<readonly string[]>(initial);
  return (
    <div className="max-w-sm">
      <SelectField
        field={{
          kind: 'select',
          id: 'systems',
          label: 'Systems',
          options,
          multi,
          maxSelected,
          required: true,
        }}
        id="systems"
        describedBy={undefined}
        invalid={false}
        disabled={disabled}
        value={value}
        onChange={setValue}
        onBlur={() => undefined}
      />
    </div>
  );
}

const SHORT = ['prod', 'stage', 'dev'];
const LIST = ['Low', 'Normal', 'High', 'Urgent', 'Blocker', 'Unknown'];
const MANY = Array.from({ length: 20 }, (_, index) => `Service ${index + 1}`);

const meta = preview.meta({
  title: 'Blocks/Questions and forms/Select field',
  component: SelectField,
  parameters: {
    docs: {
      description: {
        component:
          'A list field takes its look from its size. One answer among up to four options of up to 16 characters: segments, or a list when they do not fit a row. Up to twelve options or long labels: a list. More than twelve: a list with "Search…", which filters by substring regardless of case. Several answers among up to twelve: checkbox chips, the unchosen unavailable at the limit. Several among more: the list stays open after a pick and the chosen stand under the field as chips with "×". Segments are a `radiogroup`, chips a group of checkboxes named by the field, a searchable list a `combobox`.',
      },
    },
  },
});

export const Segments = meta.story({
  render: () => <Demo options={SHORT} initial={['prod']} />,
});

export const List = meta.story({
  render: () => <Demo options={LIST} initial={['High']} />,
});

export const Chips = meta.story({
  render: () => (
    <Demo options={LIST} initial={['Low', 'High']} multi maxSelected={2} />
  ),
});

export const Search = meta.story({
  tags: ['!autodocs'],
  render: () => <Demo options={MANY} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('combobox'));
  },
});

export const SearchSeveral = meta.story({
  render: () => (
    <Demo options={MANY} initial={['Service 2', 'Service 7']} multi />
  ),
});

export const Disabled = meta.story({
  render: () => <Demo options={SHORT} initial={['dev']} disabled />,
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  render: () => <Demo options={SHORT} initial={['prod']} />,
});
