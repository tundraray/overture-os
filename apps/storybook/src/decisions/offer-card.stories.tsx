import preview from '#.storybook/preview';

import { confirmation, fixtureId } from '@overture-os/contracts/testing';

import { OfferCard } from '@ui/features/training/offer-card';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { refused, Stacked, taken } from './stack';

const OFFER = confirmation({
  decisionId: 'offer',
  description: 'Trainer',
  kind: 'trainer.offer',
  tool: 'offer_agent',
  server: null,
  content: {
    agent: {
      id: fixtureId(5),
      kind: 'agent',
      name: 'Log review',
      description: 'Looks for the causes of errors in the logs.',
    },
    why: 'It already reads the logs of the payment services and lists the causes of errors.',
  },
});

const meta = preview.meta({
  title: 'Blocks/Decision cards/Offer card',
  component: OfferCard,
  args: { confirmation: OFFER, byChat: false, onDecide: taken },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  render: ({ confirmation: asked, onDecide }) => (
    <Stacked card={OfferCard} confirmation={asked} onDecide={onDecide} />
  ),
  parameters: {
    docs: {
      description: {
        component:
          'Before creating an agent the trainer found a library agent like it: a link to it, its description and why it fits. "Take this agent" or "Create a new one"; only the buttons answer, a message in the conversation does not.',
      },
    },
  },
});

export const Open = meta.story();

export const SendFailed = meta.story({
  args: { onDecide: refused },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('chat.testRun.offer.take'),
      }),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
