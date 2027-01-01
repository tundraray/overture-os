import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import { AnswerLink, AnswerLinkContext } from '@ui/elements/answer-link';
import { LINK_CLASS } from '@ui/lib';

const meta = preview.meta({
  title: 'Blocks/Answer content/Answer link',
  component: AnswerLink,
  args: {
    policy: { kind: 'new-tab', href: 'https://wiki.example.com/pay/timeouts' },
    className: LINK_CLASS,
    children: 'Payment gateway timeouts',
  },
  parameters: {
    docs: {
      description: {
        component: [
          'A link inside an answer.',
          '',
          '- A web address opens in a new tab; the desktop app opens it itself, in its own tabs or the browser.',
          '- A `#fragment` scrolls inside the text that holds the link, never the whole page.',
          '- An unsafe address never becomes a link.',
        ].join('\n'),
      },
    },
  },
});

export const WebPage = meta.story();

export const OpenedByDesktop = meta.story({
  decorators: [
    (Story) => (
      <AnswerLinkContext value={fn()}>
        <Story />
      </AnswerLinkContext>
    ),
  ],
});
