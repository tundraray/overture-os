import preview from '#.storybook/preview';

import { CopyTextButton } from '@ui/shared/copy-text-button';
import { ShellServicesProvider } from '@ui/testing/shell-services';

const meta = preview.meta({
  title: 'Components/Buttons/Copy text button',
  component: CopyTextButton,
  args: { getText: () => 'The payment gateway answered in 31 seconds.' },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          '"Copy" under a message or a report. The button shows a check for a moment, and "Copied" is said by the one live region of the shell.',
      },
    },
  },
});

export const Copy = meta.story();
