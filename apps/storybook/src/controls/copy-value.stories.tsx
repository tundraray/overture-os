import preview from '#.storybook/preview';

import { CopyValue } from '@/components/copy-value';
import { ShellServicesProvider } from '@ui/testing/shell-services';

const meta = preview.meta({
  title: 'Components/Fields/Copy value',
  component: CopyValue,
  args: {
    label: 'Sign-in redirect URI',
    value: 'https://overture-os.corp/auth/oidc/7/callback',
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="max-w-sm">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'A value the person takes elsewhere: read-only, selectable, with a button named "Copy: {label}". After copying the icon is a check for 2 seconds and "Copied" is shown and announced politely.',
      },
    },
  },
});

export const Default = meta.story();

export const LongValue = meta.story({
  args: {
    label: 'Public key',
    value: 'ssh-ed25519-AAAAC3NzaC1lZDI1NTE5AAAAIGb3Qk0'.repeat(3),
  },
});

export const Focused = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.tab();
  },
});
