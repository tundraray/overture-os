import preview from '#.storybook/preview';
import { BotIcon, FileTextIcon } from 'lucide-react';
import { fn } from 'storybook/test';

import {
  ComposerActionRow,
  ComposerAddMenu,
} from '@ui/elements/composer-add-menu';

const meta = preview.meta({
  title: 'Blocks/Chat composer/Composer add menu',
  component: ComposerAddMenu,
  args: {
    maxFileMb: 20,
    attach: fn(),
    field: false,
    children: (
      <>
        <ComposerActionRow
          icon={BotIcon}
          name="Log review"
          hint="Finds the causes of errors in the logs"
          mark="new"
        />
        <ComposerActionRow
          icon={FileTextIcon}
          name="Weekly report of every error of the checkout service and its neighbours"
          source="plugin Backoffice"
          hint="Unavailable while the plugin is off"
          disabled
        />
      </>
    ),
  },
  parameters: {
    docs: {
      description: {
        component: [
          'The "+" menu of the message field: attach files and start what the conversation offers.',
          '',
          '- After an item is chosen focus goes to the message field; after any other close it returns to "+".',
          '- The same file can be chosen again.',
        ].join('\n'),
      },
    },
  },
});

export const Closed = meta.story();

export const Open = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});

export const UnknownFileLimit = meta.story({
  args: { maxFileMb: undefined, children: null },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});
