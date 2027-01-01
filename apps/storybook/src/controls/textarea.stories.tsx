import preview from '#.storybook/preview';

import { Textarea } from '@ui/elements/textarea';

const meta = preview.meta({
  title: 'Components/Fields/Textarea',
  component: Textarea,
  args: { 'aria-label': 'Note', placeholder: 'Note' },
  parameters: {
    docs: {
      description: {
        component:
          'Text of several lines; the field grows with what is typed. Enter starts a new line.',
      },
    },
  },
  render: (args) => <Textarea {...args} className="max-w-sm" />,
});

export const Empty = meta.story();
export const LongText = meta.story({
  args: {
    defaultValue:
      'The payment gateway answers in half a minute at night, and the checkout waits for thirty seconds. Raise the limit or retry once, then tell the on-call engineer.\nA second line.',
  },
});
export const Disabled = meta.story({
  args: { defaultValue: 'Read only for now', disabled: true },
});
export const Invalid = meta.story({ args: { 'aria-invalid': true } });
