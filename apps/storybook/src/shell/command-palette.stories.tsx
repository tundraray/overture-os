import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { screen, userEvent } from 'storybook/test';

import {
  conversationMatch,
  conversationView,
  searchResponse,
} from '@overture-os/contracts/testing';

import { WebShell } from '../environments';
import { conversationHandlers, uses } from '../handlers';
import { text } from '../testing/play';

import { list, placedList, TALK } from './data';

const view = conversationView({ entries: TALK });

const open = async () => {
  // The shell hears the shortcut once it is mounted.
  await screen.findByRole('navigation', { name: text('shell.rail.label') });
  await userEvent.keyboard('{Control>}k{/Control}');
  await screen.findByRole('combobox', {}, { timeout: 5000 });
};

const type = (query: string) => async () => {
  await open();
  await userEvent.keyboard(query);
};

const answers = (matches = [conversationMatch({ threadId: 't2' })]) =>
  uses(
    list(),
    http.get('/api/search', () => HttpResponse.json(searchResponse(matches))),
  );

const meta = preview.meta({
  title: 'Blocks/App shell/Command palette',
  component: WebShell,
  args: { path: '/' },
  play: open,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `Ctrl/⌘+K: one window that finds commands and conversations. It does nothing that is not already on a button or in a menu.

- A command's name starts with a verb, except where it repeats a button's name; a command with a second step ends with "…". A toggle is named for what it will do. "Go to" and view rows are just page names.
- A modal dialog named "Command palette" with a combobox and a grouped listbox. Focus stays in the field; ↑ and ↓ walk all groups and wrap, Enter runs, Tab does not leave. The pointer selects too; the first row is selected on opening.
- Esc closes, or returns from the second step; Backspace in the empty field of a second step goes back. Ctrl/⌘+K closes it too.
- Commands are filtered at once, ignoring case and ё/е; conversations are searched from two characters after a pause. "Searching…", "Couldn't find conversations" with "Try again" and nothing found have their own rows; the number of conversations found is announced once per query.
- The window closes before the command runs. Focus goes where the command puts it, otherwise back where it was.
- A name step opens with the text selected; an empty name is refused until something is typed.
- Below 768 px it stays at the top, at full width.`,
      },
    },
  },
  ...uses(list()),
});

export const Open = meta.story();

export const InAConversation = meta.story({
  tags: ['!autodocs'],
  args: { path: '/chat/t1' },
  ...uses(placedList(), ...conversationHandlers(view)),
});

export const Found = meta.story({
  tags: ['!autodocs'],
  play: type('ch'),
  ...answers(),
});

export const Searching = meta.story({
  tags: ['!autodocs'],
  play: type('ch'),
  ...uses(
    list(),
    http.get('/api/search', () => delay('infinite')),
  ),
});

export const SearchFailed = meta.story({
  tags: ['!autodocs'],
  play: type('ch'),
  ...uses(
    list(),
    http.get('/api/search', () => new HttpResponse(null, { status: 500 })),
  ),
});

export const NothingFound = meta.story({
  tags: ['!autodocs'],
  play: type('qqqq'),
  ...answers([]),
});

export const NewNameStep = meta.story({
  tags: ['!autodocs'],
  args: { path: '/chat/t1' },
  play: async () => {
    await type(text('shell.palette.commands.rename'))();
    await userEvent.keyboard('{Enter}');
  },
  ...uses(
    list(),
    ...conversationHandlers(view),
    http.get('/api/search', () => HttpResponse.json(searchResponse([]))),
  ),
});

export const EmptyNameRefused = meta.story({
  tags: ['!autodocs'],
  args: { path: '/chat/t1' },
  play: async () => {
    await type(text('shell.palette.commands.rename'))();
    // The name comes selected: Backspace empties the field.
    await userEvent.keyboard('{Enter}');

    await screen.findByRole('combobox', {
      name: text('shell.palette.steps.conversationName'),
    });

    await userEvent.keyboard('{Backspace}{Enter}');
  },
  ...uses(
    list(),
    ...conversationHandlers(view),
    http.get('/api/search', () => HttpResponse.json(searchResponse([]))),
  ),
});

export const SectionStep = meta.story({
  tags: ['!autodocs'],
  args: { path: '/chat/t1' },
  play: async () => {
    await type(text('shell.palette.commands.move'))();
    await userEvent.keyboard('{Enter}');
  },
  ...uses(
    placedList(),
    ...conversationHandlers(view),
    http.get('/api/search', () => HttpResponse.json(searchResponse([]))),
  ),
});

export const NarrowScreen = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  play: async () => {
    // The shell hears the shortcut once it is mounted.
    await screen.findByRole('button', { name: text('shell.sidebar.newChat') });
    await userEvent.keyboard('{Control>}k{/Control}');
  },
});
