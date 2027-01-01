import preview from '#.storybook/preview';

import { PasswordField } from '@ui/elements/password-field';

const meta = preview.meta({
  title: 'Components/Fields/Password field',
  component: PasswordField,
  args: {
    id: 'password',
    label: 'Password',
    autoComplete: 'current-password',
    value: 'correct horse battery',
    error: undefined,
    disabled: false,
    onChange: () => undefined,
  },
  parameters: {
    docs: {
      description: {
        component:
          'A password with a button that shows what was typed; the button has `aria-pressed`. With `panel` it is the password of another person set by an administrator, so password managers neither fill nor save it. An error is the description of the field and is announced.',
      },
    },
  },
  render: (args) => (
    <div className="max-w-sm">
      <PasswordField {...args} />
    </div>
  ),
});

export const Hidden = meta.story();

export const Shown = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});

export const WithError = meta.story({
  args: { value: 'short', error: 'At least 12 characters.' },
});
export const Disabled = meta.story({ args: { disabled: true } });
export const Panel = meta.story({
  args: { panel: true, autoComplete: 'new-password', label: 'New password' },
});
