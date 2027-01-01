import preview from '#.storybook/preview';
import { screen } from 'storybook/test';

import { EditorHeaderActions } from '@ui/features/library/editor-header';
import { BORIS } from '../testing/people';
import { text } from '../testing/play';

import {
  AGENT,
  DEEP_AGENT,
  detailOf,
  libraryHandler,
  LibraryParts,
} from './data';

const SAVED = detailOf(AGENT);

const SHARED = detailOf({
  ...AGENT,
  audience: { roles: [], users: [BORIS] },
});

const openMenu = async ({
  userEvent,
}: {
  userEvent: { click: (element: Element) => Promise<void> };
}) => {
  await userEvent.click(
    await screen.findByRole('button', {
      name: text('library.row.actions', { name: AGENT.name }),
    }),
  );
};

const meta = preview.meta({
  title: 'Blocks/Library/Editor header',
  component: EditorHeaderActions,
  args: {
    mode: 'user',
    record: SAVED,
    changed: false,
    copyPending: false,
    copyErrorId: undefined,
    onCopy: () => undefined,
    onShared: () => undefined,
  },
  decorators: [
    (Story) => (
      <LibraryParts>
        <div className="flex min-h-80 items-start justify-end">
          <Story />
        </div>
      </LibraryParts>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The right end of the header of the editor and of a deep agent’s card: "Who can see it", the next step and the menu "⋯", each changing item only by its right. While the form has unsaved changes "Use in chat" and "Refine in chat" are unavailable and say to save first. While the record is shared "Refine in chat" is unavailable with the reason: the chat does not change a record others see. In the panel a deep agent has "Memory", and a system record the administrator created has "Delete" alone.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(libraryHandler());
  },
});

export const Menu = meta.story({ play: openMenu });

export const UnsavedChanges = meta.story({
  tags: ['!autodocs'],
  args: { changed: true },
  play: openMenu,
});

export const Shared = meta.story({
  tags: ['!autodocs'],
  args: { record: SHARED },
  play: openMenu,
});

export const DeepAgent = meta.story({
  args: { record: detailOf(DEEP_AGENT) },
});

export const Panel = meta.story({
  args: {
    mode: 'system',
    record: detailOf({ ...DEEP_AGENT, mine: false, author: null }),
  },
});

export const Copying = meta.story({ args: { copyPending: true } });
