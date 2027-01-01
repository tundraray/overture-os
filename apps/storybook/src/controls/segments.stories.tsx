import preview from '#.storybook/preview';
import { useState } from 'react';

import { Segments } from '@ui/elements/segments';

const ITEMS = [
  { value: 'all', label: 'All' },
  { value: 'open', label: 'Open' },
  { value: 'done', label: 'Done' },
] as const;

type Value = (typeof ITEMS)[number]['value'];

function Demo({
  initial,
  disabled,
}: {
  initial: Value | null;
  disabled?: boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <Segments
      aria-label="Status"
      items={ITEMS}
      value={value}
      onChange={setValue}
      disabled={disabled}
      className="flex gap-2"
    />
  );
}

const meta = preview.meta({
  title: 'Components/Choice/Segments',
  parameters: {
    docs: {
      description: {
        component:
          'A choice of two to four short words in a row; more, or long labels, go to a select. It is a radio group: one Tab stop, arrows move between segments and pick, and the picked one keeps focus. The row has an accessible name.',
      },
    },
  },
});

export const Chosen = meta.story({ render: () => <Demo initial="all" /> });
export const NothingChosen = meta.story({
  render: () => <Demo initial={null} />,
});

export const Disabled = meta.story({
  render: () => <Demo initial="open" disabled />,
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  render: () => <Demo initial="done" />,
});
