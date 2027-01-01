import preview from '#.storybook/preview';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { press } from '../testing/play';

import { fieldReads, library, loaded, VIEW } from './view';

const openMenu = async () => {
  await loaded();
  await press('button[data-tour="composer-add"]')();
};

const meta = preview.meta({
  title: 'Blocks/Chat composer/Composer actions',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The “+” menu of the field: files, the user’s own sent texts, sending later, agents and skills of the library and connections. “Send later” says why it cannot be chosen.',
      },
    },
  },
  ...reads(VIEW, library),
});

export const Closed = meta.story();

/** A field without text: “Send later” is unavailable and says why. */
export const Menu = meta.story({
  tags: ['!autodocs'],
  play: openMenu,
});

export const MenuWithText = meta.story({
  tags: ['!autodocs'],
  ...fieldReads(VIEW, { text: 'Collect the weekly summary' }, library),
  play: openMenu,
});
