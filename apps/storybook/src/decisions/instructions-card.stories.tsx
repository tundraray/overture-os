import preview from '#.storybook/preview';

import { INSTRUCTIONS_MAX_LENGTH } from '@overture-os/contracts';
import { confirmation } from '@overture-os/contracts/testing';

import { InstructionsCard } from '@ui/features/chat/cards/instructions-card';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { Stacked, taken } from './stack';

const instructions = (decisionId: string, text: string) =>
  confirmation({
    agentId: 'root',
    decisionId,
    kind: 'identity.instructions',
    tool: 'set_personal_instructions',
    server: null,
    args: { text },
    content: { text },
  });

const meta = preview.meta({
  title: 'Blocks/Decision cards/Instructions card',
  component: InstructionsCard,
  args: {
    confirmation: instructions(
      'i1',
      "I'm an SRE on the payments team. Answer briefly and give commands for bash.",
    ),
    byChat: true,
    onDecide: taken,
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  render: ({ confirmation: asked, onDecide }) => (
    <Stacked
      key={asked.decisionId}
      card={InstructionsCard}
      confirmation={asked}
      onDecide={onDecide}
    />
  ),
  parameters: {
    docs: {
      description: {
        component:
          'The main chat proposes the new text of "How to work with me". "Save" takes it, "Edit" opens it in a field with a counter of the characters left, "Decline" refuses. A text over the limit is not sent: focus goes to the field and the error says how much to cut. "Cancel" and Esc drop the edit and return focus to "Edit". An empty text removes the instruction, and the card says so.',
      },
    },
  },
});

export const Open = meta.story();

export const Removal = meta.story({
  args: { confirmation: instructions('i2', '') },
});

export const Editing = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('agents.instructions.edit'),
      }),
    );
  },
});

export const TooLong = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('agents.instructions.edit'),
      }),
    );

    await userEvent.clear(canvas.getByRole('textbox'));

    await userEvent.paste(
      'Answer briefly. '.repeat(INSTRUCTIONS_MAX_LENGTH / 16 + 2),
    );

    await userEvent.click(
      canvas.getByRole('button', {
        name: text('agents.instructions.saveEdited'),
      }),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
