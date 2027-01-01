import preview from '#.storybook/preview';

import { ActionCard } from '@ui/features/chat/cards/decision/action-card';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { CODE_RUN, REFUND } from './requests';
import { pending, refused, Stacked, taken } from './stack';

const meta = preview.meta({
  title: 'Blocks/Decision cards/Decision card',
  component: ActionCard,
  args: { confirmation: REFUND, byChat: true, onDecide: taken },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  render: ({ confirmation, onDecide }) => (
    <Stacked
      key={confirmation.decisionId}
      card={ActionCard}
      confirmation={confirmation}
      onDecide={onDecide}
    />
  ),
  parameters: {
    docs: {
      description: {
        component: [
          "A card that asks the user whether work may go on: run a changing action, start a deep agent by its brief, create, change or delete a library record, take a similar agent or create one by the trainer's plan, approve the order of actions, connect an MCP server, or send a message that a button of somebody else's app wrote. Until it is answered the agent, the chat or the trainer waits. One action card stands in the conversation and in the history of the agent that asked; answering in one place closes both.",
          '**Where it stands.** Action, brief, record, personal instruction, order of actions and connection wait in the "Waiting for your answer" stack above the message field, and the feed keeps only the row of the call with the outcome in one word; the card itself has no outcome view. The trainer\'s "similar agent" and "plan" are accepted only by the buttons of the card: a message in the conversation is not an answer. The send card of an app stands on the app\'s screen, not in the stack, because nobody but the user is waiting.',
          '**Text.** The source names an agent by its description in quotes; the chat\'s own request reads "Chat wants to run:". In the assistant\'s conversation the assistant is named instead, and one muted line "For: ..." under the head of the open card says what the turn is about. The brief and the values of the arguments are never cut: the user approves what was read. The script of a code run is folded and opens whole and unchanged. The "Can call" list is never cut or folded; tool names are not translated. Button labels are verbs without icons.',
          '**Answering.** While an answer is sent every button is unavailable and the pressed one shows a spinner; a second press does nothing. A refused send adds the error line and the same button retries. An answer given in another copy or browser tab removes the card without an error line. Only the user moves the buttons, by opening an edit, the raw arguments or the script.',
          '**Keyboard and focus.** Tab goes through the link of the source, the disclosures (script, then raw view), then the buttons and fields; Enter and Space press; Esc in an edit equals "Cancel". Opening a disclosure keeps focus on it. "Edit" moves focus to the question field and "Cancel" returns it to "Edit". After an answer the stack moves focus on.',
          '**Announcements and roles.** The card is a `group` named by what it asks. Arguments are a description list, a disclosure is a `button` with `aria-expanded`. "Can call" is a list named by its caption, each item read as "name — changes" or "name — reads": the word carries the mark, not the colour, and there are no Tab stops in it. A failed send is one `alert`. Status is carried by icon and text, the tint only supports it.',
        ].join('\n\n'),
      },
    },
  },
});

export const Waiting = meta.story();

/** Press "Approve": the pressed button shows a spinner and nothing else can be pressed. */
export const Sending = meta.story({
  args: { onDecide: pending },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('agents.decision.approve'),
      }),
    );
  },
});

export const SendFailed = meta.story({
  args: { onDecide: refused },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('agents.decision.approve'),
      }),
    );
  },
});

export const RawArguments = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('agents.valueRows.showJson'),
      }),
    );
  },
});

/** A code run adds the list of the tools it can call; the script is folded. */
export const CodeRun = meta.story({
  args: { confirmation: CODE_RUN },
});

export const CodeRunWithScript = meta.story({
  args: { confirmation: CODE_RUN },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('agents.runCode.showScript'),
      }),
    );
  },
});

export const Narrow = meta.story({
  args: { confirmation: CODE_RUN },
  globals: { viewport: { value: 'mobile2' } },
});
