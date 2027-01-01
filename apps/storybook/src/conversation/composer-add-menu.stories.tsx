import preview from '#.storybook/preview';
import { BotIcon, FileTextIcon, PlugIcon } from 'lucide-react';
import { fn, screen } from 'storybook/test';

import {
  ComposerActionRow,
  ComposerAddMenu,
} from '@ui/elements/composer-add-menu';
import { DropdownMenuSeparator } from '@ui/elements/dropdown-menu';
import { MenuSub } from '@ui/elements/menu-sub';

const meta = preview.meta({
  title: 'Blocks/Chat composer/Composer add menu',
  component: ComposerAddMenu,
  args: {
    maxFileMb: 20,
    attach: fn(),
    field: false,
    children: (choose) => (
      <>
        <DropdownMenuSeparator />
        <MenuSub
          title="Agents"
          className="w-sm max-w-[calc(100vw-2rem)]"
          trigger="Agents"
        >
          <ComposerActionRow
            icon={BotIcon}
            name="Log review"
            hint="Finds the causes of errors in the logs"
            mark="new"
            onClick={choose}
          />
          <ComposerActionRow
            icon={FileTextIcon}
            name="Weekly report of every error of the checkout service and its neighbours"
            source="plugin Backoffice"
            hint="Unavailable while the plugin is off"
            disabled
          />
        </MenuSub>
        <ComposerActionRow icon={PlugIcon} name="Connections" />
      </>
    ),
  },
  parameters: {
    docs: {
      description: {
        component: [
          'The "+" menu of the message field: attach files and start what the conversation offers. Agents and skills stand in submenus, with a search from the ninth.',
          '',
          '- After an item is chosen focus goes to the message field; after any other close it returns to "+".',
          '- An item that cannot be used now is absent, not disabled.',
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

export const SubmenuOpen = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));

    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Agents' }),
    );
  },
});

export const UnknownFileLimit = meta.story({
  args: { maxFileMb: undefined, children: undefined },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});
