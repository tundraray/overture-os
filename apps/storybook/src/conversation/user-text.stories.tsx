import preview from '#.storybook/preview';

import { ChatMessageRow, UserMessageRoot } from '@ui/elements/chat';
import { UserText } from '@ui/elements/user-text';

const meta = preview.meta({
  title: 'Blocks/Chat messages/User text',
  component: UserText,
  args: { text: 'Why did the checkout time out last night?' },
  decorators: [
    (Story) => (
      <UserMessageRoot>
        <ChatMessageRow role="user">
          <Story />
        </ChatMessageRow>
      </UserMessageRoot>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          "A user's own text, never read as Markdown. Only a line that starts with «> » is a quote; every other line break stays.",
      },
    },
  },
});

export const Plain = meta.story();

export const Quoted = meta.story({
  args: {
    text: '> The gateway answered in 31 seconds.\n> The checkout waits for 30.\n\nCan we raise the timeout?',
  },
});

export const SeveralLines = meta.story({
  args: {
    text: 'Check three things:\n- the logs\n- the release\n\n**Today.**',
  },
});

export const LongWord = meta.story({
  args: {
    text: 'https://logs.example.com/search?query=timeout+payment-gateway&from=2026-10-27T00:00:00Z&to=2026-10-28T00:00:00Z',
  },
});
