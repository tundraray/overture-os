import type { StoryContext } from '@storybook/nextjs-vite';
import preview from '#.storybook/preview';
import { useState } from 'react';

import { DateField } from '@ui/question-form/date-field';

type DemoProps = {
  initial?: string;
  withTime?: boolean;
  required?: boolean;
  invalid?: boolean;
  disabled?: boolean;
};

function Demo({
  initial = '',
  withTime = false,
  required = true,
  invalid = false,
  disabled = false,
}: DemoProps) {
  const [value, setValue] = useState(initial);
  return (
    <DateField
      field={{
        kind: 'date',
        id: 'due',
        label: 'Due',
        withTime,
        required,
        min: withTime ? '2026-12-07T00:00' : '2026-12-07',
      }}
      id="due"
      describedBy={undefined}
      invalid={invalid}
      disabled={disabled}
      value={value}
      onChange={setValue}
      onBlur={() => undefined}
    />
  );
}

const meta = preview.meta({
  title: 'Blocks/Questions and forms/Date field',
  component: DateField,
  parameters: {
    docs: {
      description: {
        component:
          'A date of a form: a button with the date by the rules of the language, the month as a word, or "Pick a date". Click, Enter, Space or Alt+↓ open the calendar; arrows move by days, PageUp and PageDown by months, Enter picks and closes, Esc closes without a pick. Days outside the bounds are unavailable. With time an "hh:mm" field stands under the calendar, 24 hours, and picking a day keeps it open. An optional field has "Clear". The button is named "label: value".',
      },
    },
  },
});

const open = async ({ canvas, userEvent }: StoryContext) => {
  await userEvent.click(canvas.getByRole('button', { name: /^Due/ }));
};

export const Empty = meta.story({ render: () => <Demo /> });

export const Chosen = meta.story({
  render: () => <Demo initial="2026-12-15" />,
});

export const WithTime = meta.story({
  render: () => <Demo initial="2026-12-15T14:30" withTime />,
});

export const Calendar = meta.story({
  tags: ['!autodocs'],
  render: () => <Demo initial="2026-12-15" required={false} />,
  play: open,
});

export const CalendarWithTime = meta.story({
  tags: ['!autodocs'],
  render: () => <Demo initial="2026-12-15T14:30" withTime />,
  play: open,
});

export const Invalid = meta.story({ render: () => <Demo invalid /> });

export const Disabled = meta.story({
  render: () => <Demo initial="2026-12-15" disabled />,
});
