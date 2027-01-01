import type { StoryContext } from '@storybook/nextjs-vite';
import preview from '#.storybook/preview';
import { screen } from 'storybook/test';

import { WebShell } from '../environments';
import { noPeopleHandler } from '../testing/people';
import { text } from '../testing/play';

import { APP, appReads, appSummary, dashboard } from './data';

const openMenu = async ({ canvas, userEvent }: StoryContext) => {
  await userEvent.click(
    await canvas.findByRole('button', {
      name: text('library.row.actions', { name: 'Payment errors' }),
    }),
  );
};

const choose =
  (item: () => string) =>
  async (context: StoryContext): Promise<void> => {
    await openMenu(context);

    await context.userEvent.click(
      await screen.findByRole('menuitem', { name: item() }),
    );
  };

const meta = preview.meta({
  title: 'Blocks/Generated apps/App owner actions',
  component: WebShell,
  args: { path: `/apps/${APP}` },
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component:
          'What the owner does to an app, from its card in “Space” and from its page: “Refine in chat” opens a new conversation with the template in its field, then who can see it, the return to the previous version (page only, none in version 1) and “Delete”. The page leaves to “Space” after a delete, a card only goes. Below 768 px the first two move into “⋯”.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(...appReads(appSummary()), ...dashboard, noPeopleHandler);
  },
});

export const Menu = meta.story({ play: openMenu });

export const Rollback = meta.story({
  tags: ['!autodocs'],
  play: choose(() => text('library.pluginPage.rollback', { version: 2 })),
});

export const DeleteQuestion = meta.story({
  tags: ['!autodocs'],
  play: choose(() => text('space.menu.delete')),
});

export const NarrowMenu = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  play: openMenu,
});
