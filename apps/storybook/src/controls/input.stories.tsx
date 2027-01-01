import preview from '#.storybook/preview';

import { Input } from '@ui/elements/input';
import { BORIS } from '../testing/people';

const meta = preview.meta({
  title: 'Components/Fields/Input',
  component: Input,
  args: { 'aria-label': 'Name', placeholder: 'Name' },
  parameters: {
    docs: {
      description: {
        component:
          'A single line of text. A field has a visible label; a placeholder is an example or the name of a search, never the only label of a form field.',
      },
    },
  },
  render: (args) => <Input {...args} className="max-w-sm" />,
});

export const Empty = meta.story();
export const Filled = meta.story({ args: { defaultValue: BORIS.name } });
export const LongText = meta.story({
  args: {
    defaultValue:
      'A very long value that does not fit into the field and scrolls inside it instead of wrapping',
  },
});
export const Disabled = meta.story({
  args: { defaultValue: BORIS.name, disabled: true },
});
export const Invalid = meta.story({ args: { 'aria-invalid': true } });
