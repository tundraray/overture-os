import preview from '#.storybook/preview';
import { useState } from 'react';

import { Calendar } from '@ui/elements/calendar';

const MONTH = new Date(2026, 10, 1);

function Demo({
  initial,
  disabledBefore,
}: {
  initial?: Date;
  disabledBefore?: Date;
}) {
  const [selected, setSelected] = useState(initial);
  return (
    <Calendar
      mode="single"
      defaultMonth={MONTH}
      selected={selected}
      onSelect={setSelected}
      disabled={
        disabledBefore === undefined ? undefined : { before: disabledBefore }
      }
    />
  );
}

const meta = preview.meta({
  title: 'Components/Fields/Calendar',
  parameters: {
    docs: {
      description: {
        component:
          'A month to pick one day in, opened from a date field. Tab reaches the arrows of the month and then one day; arrows move by day and week, Page Up and Page Down by month, Enter or Space pick. A day out of range is unavailable.',
      },
    },
  },
});

export const Chosen = meta.story({
  render: () => <Demo initial={new Date(2026, 10, 18)} />,
});
export const NothingChosen = meta.story({ render: () => <Demo /> });
export const UnavailableDays = meta.story({
  render: () => <Demo disabledBefore={new Date(2026, 10, 12)} />,
});
