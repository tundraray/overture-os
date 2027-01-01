import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { fn, screen, within } from 'storybook/test';

import type { PromptHistoryResponse } from '@overture-os/contracts';
import { FIXTURE_TIME, fixtureId } from '@overture-os/contracts/testing';

import { MyPromptsDialog } from '@ui/features/chat/my-prompts';
import { InShell } from '../environments';
import { uses } from '../handlers';
import { press, text } from '../testing/play';

const row = (
  seq: number,
  text: string,
  threadTitle: string,
  starred = false,
) => ({
  text,
  marks: [],
  threadId: fixtureId(21),
  seq,
  threadTitle,
  sentAt: FIXTURE_TIME,
  starred,
});

const PROMPTS: PromptHistoryResponse = {
  prompts: [
    row(1, 'Collect the weekly summary', 'Weekly summary', true),
    row(
      2,
      'Why did the checkout time out last night?\nLook at the gateway logs first, then at the retries of the checkout and say which of them filled the queue.',
      'Payment outage, 1 December',
    ),
    row(3, 'Raise the limit to 45 seconds', ''),
  ],
  nextCursor: null,
};

const answers = (response: () => Response | Promise<Response>) =>
  uses(http.get('/api/prompts', response));

const meta = preview.meta({
  title: 'Blocks/Chat composer/My prompts',
  component: MyPromptsDialog,
  args: {
    open: true,
    threadId: 't1',
    onOpenChange: fn(),
    onChoose: fn(),
    finalFocus: () => null,
  },
  parameters: {
    docs: {
      description: {
        component: `The user’s own sent texts, found and put into the message field.

**When.** To send again what was sent before. It only finds and inserts: it does not edit or send.

**Text.** Texts are not translated. A row shows line breaks as spaces and inserts them as breaks. The same text stands once, with its latest conversation and time; a conversation without a title reads “New conversation”.

**Keyboard.** The dialog “My prompts” opens with the focus in search. ↓ goes from the search to the first row, ↑ and ↓ move by rows, ↑ from the first returns; Tab goes from a row to its star; ← and → move the choice of where to search; Esc closes. After an insert or a close the focus returns to the message field, the caret after the inserted text. A row starred or unstarred stays in place until the next search.

**Announcements.** The search field is named by its placeholder; the scope is the radio group “Where to search”, absent in a new conversation. A row’s button is named by the start of its text, the conversation and the time; the star is a toggle “Favourite” (\`aria-pressed\`). Nothing found and a failed read are statuses, a star that was not saved is an alert. Below 768px the dialog is a bottom sheet.`,
      },
    },
  },
  decorators: [
    (Story) => (
      <InShell>
        <Story />
      </InShell>
    ),
  ],
  ...answers(() => HttpResponse.json(PROMPTS)),
});

export const Prompts = meta.story();

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...answers(async () => {
    await delay('infinite');
    return new HttpResponse();
  }),
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  ...answers(() => HttpResponse.json({ prompts: [], nextCursor: null })),
});

/** The read answers 500 on purpose. */
export const Failed = meta.story({
  tags: ['!autodocs'],
  ...answers(() => new HttpResponse(null, { status: 500 })),
});

/** The other place to search holds nothing. */
export const NothingFound = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.get('/api/prompts', ({ request }) => {
      const here = new URL(request.url).searchParams.has('threadId');
      return HttpResponse.json(
        here ? { prompts: [], nextCursor: null } : PROMPTS,
      );
    }),
  ),
  play: async ({ userEvent }) => {
    const scope = await screen.findByRole('radiogroup', {
      name: text('chat.prompts.scope'),
    });

    await userEvent.click(
      within(scope).getByRole('radio', {
        name: text('chat.prompts.scopes.thread'),
      }),
    );

    await screen.findByText(text('chat.prompts.nothingFound'));
  },
});

/** The save of a star answers 500 on purpose. */
export const StarNotSaved = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.get('/api/prompts', () => HttpResponse.json(PROMPTS)),
    http.put(
      '/api/threads/:threadId/messages/:seq/star',
      () => new HttpResponse(null, { status: 500 }),
    ),
  ),
  play: press('button[aria-pressed="false"]'),
});

export const NewConversation = meta.story({
  tags: ['!autodocs'],
  args: { threadId: null },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
