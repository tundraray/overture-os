import preview from '#.storybook/preview';
import { useState } from 'react';
import { fn } from 'storybook/test';

import { createSearchStore } from '@overture-os/client';
import type { ConversationSearchResponse } from '@overture-os/contracts';
import {
  conversationMatch,
  searchResponse,
} from '@overture-os/contracts/testing';

import {
  ConversationFind,
  ConversationFindButton,
} from '@ui/elements/conversation-find';

const matches = [1, 2, 3].map((seq) =>
  conversationMatch({
    threadId: 't1',
    place: 'message',
    seq,
    snippet: {
      text: 'the payment-gw gateway returned 502 after 30 s of waiting',
      marks: [{ start: 4, end: 14 }],
    },
  }),
);

type BarProps = {
  answer: () => Promise<ConversationSearchResponse>;
  query?: string;
};

function Bar({ answer, query = 'payment-gw' }: BarProps) {
  const [store] = useState(() => {
    const created = createSearchStore({
      api: { searchConversations: answer },
      feedTargets: { open: fn() },
      panel: { open: fn() },
      logger: { info: fn(), warn: fn() },
    });

    created.scope('t1');
    created.setQuery(query);
    created.retry();
    return created;
  });

  return (
    <div className="min-h-40">
      <ConversationFind store={store} threadId="t1" focusFallback={fn()} />
    </div>
  );
}

const meta = preview.meta({
  title: 'Blocks/Chat header/Conversation find',
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: [
          'The search bar over the feed of the open conversation: from match to match without scrolling.',
          '',
          '**When to use.** Searching inside one conversation while the feed stays visible. The command palette is modal and searches every conversation; the sidebar search replaces the list with matches.',
          '',
          '**Rules**',
          '- Matches are numbered from the newest, so loading earlier ones only grows the total; "+" says there may be more.',
          '- The newest match opens at once. The ends do not wrap around. While earlier matches may exist, "Previous match" stays available and loads them.',
          '- Search starts at two characters after a pause in typing. New messages do not join the matches until the text changes.',
          '- The text and the snippet are shown as they are; case does not matter.',
          '',
          '**Keyboard and focus**',
          '- Ctrl/⌘+F opens. Enter goes to the earlier match, Shift+Enter to the newer one, Esc closes. After a failure Enter searches again.',
          '- Focus stays in the field on every step and never goes to the feed. Closing returns it to where it was before the bar.',
          '- Opening over an open bar selects its text.',
          '',
          '**Announced**',
          '- A `search` landmark named "Find in conversation". The counter is a polite status: the number of matches and the open one are heard after each step.',
          '- The buttons are "Previous match", "Next match" and "Close search".',
        ].join('\n'),
      },
    },
  },
});

export const Matches = meta.story({
  render: () => (
    <Bar answer={() => Promise.resolve(searchResponse(matches, 'more'))} />
  ),
});

export const NoMatches = meta.story({
  render: () => <Bar answer={() => Promise.resolve(searchResponse([]))} />,
});

export const Searching = meta.story({
  render: () => <Bar answer={() => new Promise(() => undefined)} />,
});

export const Failed = meta.story({
  render: () => <Bar answer={() => Promise.reject(new Error('unavailable'))} />,
});

export const Empty = meta.story({
  render: () => (
    <Bar query="" answer={() => Promise.resolve(searchResponse([]))} />
  ),
});

export const Narrow = meta.story({
  render: () => <Bar answer={() => Promise.resolve(searchResponse(matches))} />,
  globals: { viewport: { value: 'mobile2' } },
});

export const OpenButton = meta.story({
  render: () => <ConversationFindButton shortcut="Ctrl+F" onClick={fn()} />,
  parameters: { layout: 'padded' },
});
