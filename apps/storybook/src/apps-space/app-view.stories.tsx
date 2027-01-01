import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { fn } from 'storybook/test';

import {
  APP,
  appRecord,
  code,
  DASHBOARD,
  dashboard,
  ERRORS,
  othersRecord,
  records,
  Screen,
} from './data';

/** A statement with a component the set does not have is not drawn. */
const BROKEN = [
  'root = App("Payment errors", [count, broken])',
  'errors = Query("errorsByService", {}, {total: "0"})',
  'count = Metrics([{label: "Total", value: errors.total}])',
  'broken = Gauge("Load", 4)',
].join('\n');

const meta = preview.meta({
  title: 'Blocks/Generated apps/App view',
  component: Screen,
  args: { record: appRecord(DASHBOARD) },
  parameters: {
    docs: {
      description: {
        component: [
          'The screen of an app the chat built: the blocks of its program in a column, the same screen in the preview of the compact card, in the tab of the side panel and on the app’s page. Each block with data says itself what is with its data, so a closed or broken source does not take the rest of the screen with it. Use it for data the app reads at every opening; a `present` report is a snapshot of the moment of the answer, and the widget of an MCP server is the server’s own page in a frame, which the platform knows nothing about.',
          '**Text.** Titles, labels and texts of blocks are written by the program in the language of the user’s request and are not translated. The three lines of consent name everything the app does under the viewer’s rights; the text is not softened or shortened to “access to data”. The name of the app and of its author wraps and is not truncated.',
          '**Versions and places.** A new version (a saved change or a rollback) arrives in one frame: filters and typed fields start fresh, the data is read again and a waiting send card goes. While the chat writes a change the screen works in the previous version. Consent is per version, so a colleague is asked again only for a version they have not consented to. A deleted, closed and never existing app look the same: “no longer exists” in the tab, “not found” on the page; a program that could not be read has “Retry”. The preview in the chat’s card is no taller than 320 px (240 px when narrow) and shows the last blocks.',
          '**Role and order.** The tab and the page are a `region` named by the app. Tab goes to “Open as page”, then through blocks and controls in the order of the program. The preview is hidden from a screen reader: the card’s line about the object stands for it. While the program is read the area of the blocks is `aria-busy`. A new version is announced politely once.',
          '**Consent** to a colleague’s app. The consent screen stands in place of the blocks and no call of the app goes out before it. It is part of the app’s `region`; its heading is an `h2` with the name, the list is a `ul`, Tab goes to “Confirm”, then “Decline”. Opening it takes no focus: the move that opened the app leads the focus. After “Confirm” the focus moves to the app’s `region` and “App is running” is announced politely; after “Decline” it stays on “Confirm”, and “The app is not running.” is a polite `status`. A failed save is an `alert`.',
          '**Send card.** A button of a colleague’s app that writes to the conversation shows the whole message and the context first, at the bottom edge of the app’s area, without moving the blocks. One per screen: a new press replaces it. Its role, focus and announcements are those of the decision card (see Send card of an app).',
          '**Note for the owner.** When a statement of the program was not drawn, only the owner sees how many, with one “Fix in chat” for all. Others see nothing of a missing block.',
        ].join('\n\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(...dashboard);
  },
});

export const Ready = meta.story();

export const BlocksLoading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      code('errorsByService', 'never'),
      http.get(`/api/apps/${APP}/collections/reviews`, async () => {
        await delay('infinite');
        return HttpResponse.json([]);
      }),
    );
  },
});

export const BlockNotDrawn = meta.story({
  tags: ['!autodocs'],
  args: { record: appRecord(BROKEN) },
});

export const BlockNotDrawnForColleague = meta.story({
  tags: ['!autodocs'],
  args: { record: othersRecord(BROKEN, true) },
});

export const NeedsConsent = meta.story({
  tags: ['!autodocs'],
  args: { record: othersRecord(DASHBOARD, false) },
});

export const SendCardOverBlocks = meta.story({
  tags: ['!autodocs'],
  args: { record: othersRecord(DASHBOARD, true), toChat: fn() },
  beforeEach: ({ msw }) => {
    msw.use(code('errorsByService', ERRORS), ...records());
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: /Create an incident note/ }),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
