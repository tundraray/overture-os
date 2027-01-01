import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { screen, userEvent } from 'storybook/test';

import { WebShell } from '../environments';
import { signedIn, uses } from '../handlers';
import { startingWith, text } from '../testing/play';

import { list } from './data';

const seenBy = (createdAt: string) =>
  uses(
    list(),
    signedIn({ createdAt }),
    http.put(
      '/api/auth/me/news-seen',
      () => new HttpResponse(null, { status: 204 }),
    ),
  );

const open = async () => {
  await userEvent.click(
    await screen.findByRole('button', {
      name: startingWith(text('shell.whatsNew.title')),
    }),
  );
};

const meta = preview.meta({
  title: 'Blocks/App shell/Whats new',
  render: () => <WebShell path="/" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The window of news, opened only by the user from the rail. A dot on the button says there is something not seen.

- The last 20 entries, newest first. A title is at most 60 characters without a full stop, a text at most 160. The only link label is "Try it". What cannot be seen in the interface gets no entry.
- Opening marks everything seen; the word "New" stays on those entries while the window is open.
- A non-modal \`dialog\` named by its heading, the entries a list of articles with \`h3\` headings. Focus starts on the title; Tab walks the "Try it" links, then "Close".
- It closes by "✕", Esc, a click outside, Tab leaving it or the button pressed again. Esc and "Close" return focus to the button. "Try it" closes it, and the drawer on a narrow screen.
- Below 768 px it is a sheet at the bottom.`,
      },
    },
  },
  ...seenBy('2026-12-01T00:00:00.000Z'),
});

export const Unseen = meta.story();

export const Open = meta.story({ tags: ['!autodocs'], play: open });

export const NothingNew = meta.story({
  tags: ['!autodocs'],
  play: open,
  ...seenBy('2100-01-01T00:00:00.000Z'),
});

export const NarrowScreen = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  play: async () => {
    await userEvent.click(
      await screen.findByRole('button', {
        name: startingWith(text('shell.header.menu')),
      }),
    );

    await open();
  },
});
