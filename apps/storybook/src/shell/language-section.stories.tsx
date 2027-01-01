import preview from '#.storybook/preview';

import { LanguageSection } from '@ui/features/account/language-section';

import { inSection } from './section-frame';

const meta = preview.meta({
  title: 'Blocks/Account/Language section',
  component: LanguageSection,
  decorators: [inSection],
  parameters: {
    docs: {
      description: {
        component:
          'The language of the interface, as a radio group. It applies at once and is announced. Text written by users and agents is not translated.',
      },
    },
  },
});

export const Filled = meta.story();
