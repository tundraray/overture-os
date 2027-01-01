import preview from '#.storybook/preview';
import { useState } from 'react';

import { Input } from '@ui/elements/input';
import { OptionList } from '@ui/elements/option-list';

const OPTIONS = [
  { label: 'Refund', description: 'The money returns to the same card.' },
  { label: 'Store credit', description: 'The sum stays on the account.' },
  { label: 'Replacement' },
];

type DemoProps = {
  multiple?: boolean;
  initial?: string[];
  maxSelected?: number;
  withOther?: boolean;
  disabled?: boolean;
};

function Demo({
  multiple = false,
  initial = [],
  maxSelected,
  withOther = false,
  disabled,
}: DemoProps) {
  const [selected, setSelected] = useState(initial);
  const [chosen, setChosen] = useState(false);
  const [text, setText] = useState('');
  return (
    <div className="max-w-lg">
      <OptionList
        options={OPTIONS}
        multiple={multiple}
        selected={selected}
        onSelectedChange={(labels) => {
          setSelected(labels);
          if (!multiple) setChosen(false);
        }}
        maxSelected={maxSelected}
        disabled={disabled}
        other={
          withOther
            ? {
                label: 'Other',
                chosen,
                filled: text !== '',
                onChosenChange: (next) => {
                  setChosen(next);
                  if (next && !multiple) setSelected([]);
                },
                field: (
                  <Input
                    aria-label="Your answer"
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                  />
                ),
              }
            : undefined
        }
      />
    </div>
  );
}

const meta = preview.meta({
  title: 'Components/Choice/Option list',
  parameters: {
    docs: {
      description: {
        component:
          'The options of a question, a row each. One answer is a radio group: one Tab stop, arrows pick. Several are checkboxes; at the limit the rows not chosen are locked. A description is the description of its control. The number plaques show only from 768 px with a precise pointer; each control reports its number in `aria-keyshortcuts`.',
      },
    },
  },
});

export const One = meta.story({ render: () => <Demo initial={['Refund']} /> });
export const Several = meta.story({
  render: () => <Demo multiple initial={['Refund']} />,
});
export const LimitReached = meta.story({
  render: () => (
    <Demo multiple maxSelected={2} initial={['Refund', 'Store credit']} />
  ),
});
export const WithOther = meta.story({ render: () => <Demo withOther /> });
export const Disabled = meta.story({
  render: () => <Demo initial={['Refund']} disabled />,
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  render: () => <Demo withOther />,
});
