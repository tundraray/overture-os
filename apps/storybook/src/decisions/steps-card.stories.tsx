import preview from '#.storybook/preview';

import { confirmation } from '@overture-os/contracts/testing';

import { StepsCard } from '@ui/features/chat/cards/decision/steps-card';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { refused, Stacked, taken } from './stack';

const stepsRequest = (steps: string[]) =>
  confirmation({
    agentId: 'root',
    decisionId: 's1',
    kind: 'agents.action_plan',
    tool: 'propose_steps',
    server: null,
    args: { steps },
    content: { steps },
  });

const meta = preview.meta({
  title: 'Blocks/Decision cards/Steps card',
  component: StepsCard,
  args: {
    confirmation: stepsRequest([
      'Find the failed payments of the last day in the logs.',
      'Create one incident ticket with their list.',
      'Send its link to the on-call engineer.',
    ]),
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
    <Stacked card={StepsCard} confirmation={asked} onDecide={onDecide} />
  ),
  parameters: {
    docs: {
      description: {
        component:
          'In the "agree first" mode of a conversation its agent proposes the steps it will take before it changes anything. The steps are a numbered list (`ol`), never cut; a hint under them says that each change is still asked about. There is no editing on the card: to change the steps, reject them and write what to fix. Steps that cannot be read are shown as an action card.',
      },
    },
  },
});

export const Open = meta.story();

export const ManyLongSteps = meta.story({
  args: {
    confirmation: stepsRequest(
      Array.from(
        { length: 10 },
        (_, index) =>
          `Read the log of service ${index + 1} for the last day and write down every error that repeats more than ten times.`,
      ),
    ),
  },
});

export const SendFailed = meta.story({
  args: { onDecide: refused },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('agents.actionPlan.approve'),
      }),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
