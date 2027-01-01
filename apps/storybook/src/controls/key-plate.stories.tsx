import preview from '#.storybook/preview';

import { KeyPlate } from '@ui/elements/key-plate';

const meta = preview.meta({
  title: 'Components/Menus and hints/Key plate',
  component: KeyPlate,
  args: { children: 'Enter' },
  decorators: [
    (Story) => (
      <div className="w-fit">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'One key. Not interactive and hidden from a screen reader: whoever shows it says the key in words or in `aria-keyshortcuts`.',
      },
    },
  },
});

export const Word = meta.story();
export const Letter = meta.story({ args: { children: 'K' } });
export const Sign = meta.story({ args: { children: '⌘' } });
