import preview from '#.storybook/preview';

import type { ConversationView } from '@overture-os/contracts';
import { conversationView } from '@overture-os/contracts/testing';

import {
  ChatMeter,
  ConversationMeterLine,
} from '@ui/elements/conversation-meter';

const chat = (overrides: Partial<ConversationView['chat']>) => ({
  ...conversationView().chat,
  ...overrides,
});

const HALF = chat({ contextTokens: 45_200, costUsd: 0.42 });

const meta = preview.meta({
  title: 'Blocks/Chat header/Conversation meter',
  component: ChatMeter,
  args: { chat: HALF },
  decorators: [
    (Story) => (
      <div className="flex min-h-72 w-[36rem] max-w-full items-end justify-center">
        <div className="@container flex w-full justify-end">
          <Story />
        </div>
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          "Two numbers of the conversation beside the message field: the share of the compaction threshold the main agent's history takes, as a ring, and what the conversation costs. A card holds the exact numbers.",
          '',
          '**When not to use.** It chooses nothing (that is the model picker) and names no state (that is a state badge). A conversation with Codex or Claude Code has neither the button nor the line: the program manages its own context and payment.',
          '',
          '**Text**',
          '- One cost for the whole conversation, not split by agents; under a cent "< $0.01".',
          '- From 80 % the ring and bar warn, and a line with an icon says compaction is near: the word, not only the colour.',
          '- While the agent works the button keeps the last read values; there is no "stale" look.',
          '- Values change in place, without animation or moving the button.',
          '',
          '**Keyboard and focus**',
          '- Tab to the button; hover or focus shows the card; Enter and Space pin and unpin it; Esc, a press outside or the button again closes it. Focus stays on the button.',
          '',
          '**Announced**',
          '- The button is named by one phrase with the share and the cost, the same in the narrow form; `aria-expanded` says the card is pinned; the ring is hidden.',
          '- The card is the description of the button. Changes of the values are not announced.',
          '- The line of the Overview tab is not a button and takes no focus; a screen reader hears it as one phrase.',
        ].join('\n'),
      },
    },
  },
});

export const Default = meta.story();

export const CardPinned = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});

export const NearCompaction = meta.story({
  args: { chat: chat({ contextTokens: 162_000, costUsd: 3.1 }) },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});

export const EmptyHistory = meta.story({
  args: { chat: chat({ costUsd: 0 }) },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});

export const Compacted = meta.story({
  args: { chat: chat({ costUsd: 1.2 }) },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});

export const UnderACent = meta.story({
  args: { chat: chat({ contextTokens: 900, costUsd: 0.003 }) },
});

export const RingOnly = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});

export const OverviewLine = meta.story({
  render: () => (
    <div className="flex w-full flex-col gap-4">
      <ConversationMeterLine chat={HALF} />
      <ConversationMeterLine
        chat={chat({ contextTokens: 162_000, costUsd: 3.1 })}
      />
      <ConversationMeterLine chat={chat({ costUsd: 0 })} />
      <ConversationMeterLine chat={chat({ costUsd: 1.2 })} />
      <ConversationMeterLine chat={null} />
    </div>
  ),
});
