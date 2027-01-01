import preview from '#.storybook/preview';

import { ThemeSection } from '@ui/features/account/theme-section';

import { inSection } from './section-frame';

const meta = preview.meta({
  title: 'Blocks/Account/Theme section',
  component: ThemeSection,
  decorators: [inSection],
  parameters: {
    docs: {
      description: {
        component:
          'The colour theme of the interface, as a radio group with a sample of each. It applies at once and is announced. Light or dark is a separate choice in the user menu.',
      },
    },
  },
});

export const Filled = meta.story();
