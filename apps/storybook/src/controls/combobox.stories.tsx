import preview from '#.storybook/preview';
import { useState } from 'react';

import {
  Combobox,
  ComboboxDropdown,
  ComboboxInput,
  ComboboxOption,
  ComboboxSearchEmpty,
  ComboboxSearchItem,
  ComboboxSearchPopup,
  ComboboxTrigger,
} from '@ui/elements/combobox';
import { Input } from '@ui/elements/input';

const CITIES = ['Amsterdam', 'Berlin', 'Lisbon', 'Prague', 'Vienna', 'Warsaw'];

function SearchList({
  open,
  disabled,
}: {
  open?: boolean;
  disabled?: boolean;
}) {
  const [city, setCity] = useState<string | null>('Berlin');
  return (
    <div className="w-64">
      <Combobox
        items={CITIES}
        value={city}
        onValueChange={setCity}
        defaultOpen={open}
        disabled={disabled}
      >
        <ComboboxTrigger aria-label="City">
          {city ?? 'Choose a city'}
        </ComboboxTrigger>
        <ComboboxSearchPopup
          searchLabel="Search cities"
          empty={<ComboboxSearchEmpty>Nothing found</ComboboxSearchEmpty>}
        >
          {(item: string) => (
            <ComboboxSearchItem key={item} value={item}>
              {item}
            </ComboboxSearchItem>
          )}
        </ComboboxSearchPopup>
      </Combobox>
    </div>
  );
}

function TypedField() {
  return (
    <div className="w-64">
      <Combobox items={CITIES}>
        <ComboboxInput render={<Input aria-label="City" />} />
        <ComboboxDropdown empty="Nothing found">
          {(item: string) => (
            <ComboboxOption key={item} value={item}>
              {item}
            </ComboboxOption>
          )}
        </ComboboxDropdown>
      </Combobox>
    </div>
  );
}

const meta = preview.meta({
  title: 'Components/Choice/Combobox',
  parameters: {
    docs: {
      description: {
        component:
          'A list too long to scan, with a search. Two shapes: a field that opens a list with the search on top, and a field one types into with the matches under it. Arrows move, Enter picks, Esc closes; an empty result says "Nothing found". Below 768 px the list with a search is a bottom sheet.',
      },
    },
  },
});

export const Closed = meta.story({ render: () => <SearchList /> });
export const Disabled = meta.story({ render: () => <SearchList disabled /> });

export const Open = meta.story({
  tags: ['!autodocs'],
  render: () => <SearchList open />,
});

export const NothingFound = meta.story({
  tags: ['!autodocs'],
  render: () => <SearchList open />,
  play: async ({ userEvent }) => {
    await userEvent.keyboard('zz');
  },
});

export const Typed = meta.story({
  tags: ['!autodocs'],
  render: () => <TypedField />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(canvas.getByRole('combobox'), 'a');
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  render: () => <SearchList open />,
});
