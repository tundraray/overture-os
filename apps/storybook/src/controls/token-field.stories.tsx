import preview from '#.storybook/preview';

import { TokenField } from '@ui/elements/token-field';

const meta = preview.meta({
  title: 'Components/Fields/Token field',
  component: TokenField,
  args: {
    id: 'token',
    label: 'Personal token',
    hint: 'Only tracker sees the token, not the agent or the conversation.',
    placeholder: 'Paste the token',
    value: '',
    onChange: () => undefined,
  },
  parameters: {
    docs: {
      description: {
        component:
          'The "Token" variant of a secret: its rules are on the page of the secret field.',
      },
    },
  },
  render: (args) => (
    <div className="max-w-sm">
      <TokenField {...args} />
    </div>
  ),
});

export const Empty = meta.story();
export const Typed = meta.story({ args: { value: 'pat_1234567890abcdef' } });
export const Sending = meta.story({ args: { disabled: true } });
export const Refused = meta.story({
  args: { error: 'The server did not accept the token.' },
});
