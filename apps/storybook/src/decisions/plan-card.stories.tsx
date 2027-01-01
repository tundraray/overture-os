import preview from '#.storybook/preview';

import { confirmation } from '@overture-os/contracts/testing';

import { TrainerPlanCard } from '@ui/features/training/plan-card';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { SignedIn } from '../environments';
import { text } from '../testing/play';

import { pending, Stacked, taken } from './stack';

const PLAN = confirmation({
  decisionId: 'plan',
  description: 'Trainer',
  kind: 'trainer.plan',
  tool: 'propose_plan',
  server: null,
  content: {
    name: 'Payment errors',
    description:
      'Finds why payments failed and names the service that has to be fixed.',
    servers: ['logs', 'tracker'],
    tests: [
      {
        task: 'Why did the payments fail yesterday evening?',
        criteria: [
          'Names the gateway timeout',
          'Gives the number of affected orders',
        ],
      },
      {
        task: 'Which service failed most often this week?',
        criteria: [
          'Names the checkout service',
          'Gives the count of its errors',
        ],
      },
    ],
  },
});

const meta = preview.meta({
  title: 'Blocks/Decision cards/Plan card',
  component: TrainerPlanCard,
  args: { confirmation: PLAN, byChat: false, onDecide: taken },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <SignedIn>
          <Story />
        </SignedIn>
      </ShellServicesProvider>
    ),
  ],
  render: ({ confirmation: asked, onDecide }) => (
    <Stacked card={TrainerPlanCard} confirmation={asked} onDecide={onDecide} />
  ),
  parameters: {
    docs: {
      description: {
        component:
          'The trainer shows which agent it will create and on which tests it will check it, each with the criteria of its answer. It is accepted only by its buttons: a message in the conversation is not an answer. "Change the plan" opens a comment field and focuses it; "Send to the trainer" is `aria-disabled` while the field is empty, and pressing it returns focus to the field. "Cancel" and Esc remove the field with what was typed and return focus to "Change the plan".',
      },
    },
  },
});

export const Open = meta.story();

export const Changing = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('chat.testRun.plan.change'),
      }),
    );
  },
});

export const Sending = meta.story({
  args: { onDecide: pending },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('chat.testRun.plan.confirm'),
      }),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
