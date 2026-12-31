import userEvent from '@testing-library/user-event';
import type { ComponentType } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
  TRAINER_OFFER_CONFIRMATION,
  TRAINER_PLAN_CONFIRMATION,
  type Confirmation,
  type DecisionRequest,
} from '@overture-os/contracts';
import { confirmation, fixtureId } from '@overture-os/contracts/testing';

import {
  WaitingFrameContext,
  type WaitingCardProps,
} from '../../elements/card-parts';
import { render, screen, ShellServicesProvider } from '../../test-support';

import { OfferCard } from './offer-card';
import { TrainerPlanCard } from './plan-card';

/** A card as the open card of the waiting stack shows it. */
function show(
  Card: ComponentType<WaitingCardProps>,
  card: Confirmation,
  onDecide: (answer: DecisionRequest) => Promise<void>,
) {
  render(
    <ShellServicesProvider>
      <WaitingFrameContext.Provider
        value={{
          head: null,
          matter: null,
          expanded: true,
          bodyId: 'body',
          fold: () => undefined,
        }}
      >
        <Card byChat confirmation={card} onDecide={onDecide} />
      </WaitingFrameContext.Provider>
    </ShellServicesProvider>,
  );
}

const plan = confirmation({
  decisionId: 'plan',
  kind: TRAINER_PLAN_CONFIRMATION,
  tool: 'propose_plan',
  server: null,
  content: {
    name: 'Weekly writer',
    description: 'Summarize the week.',
    servers: [],
    tests: [{ task: 'Read the notes.', expected: 'A short summary.' }],
  },
});

const offer = confirmation({
  decisionId: 'offer',
  kind: TRAINER_OFFER_CONFIRMATION,
  tool: 'offer_agent',
  server: null,
  content: {
    agent: {
      id: fixtureId(7),
      kind: 'deep_agent',
      name: 'Memo writer',
      description: 'Writes memos.',
    },
    why: 'Matches the brief.',
  },
});

describe('the trainer cards of the waiting stack', () => {
  it('sends trimmed feedback to the trainer and keeps it available after a refusal', async () => {
    const send = vi
      .fn<(answer: DecisionRequest) => Promise<void>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);

    const user = userEvent.setup();
    show(TrainerPlanCard, plan, send);

    expect(
      screen.getByText('A short summary.', { exact: false }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Change the plan' }));
    const input = screen.getByRole('textbox', { name: 'What to change' });
    await user.type(input, '  Use names  ');
    const submit = screen.getByRole('button', { name: 'Send to the trainer' });
    await user.click(submit);
    await screen.findByText("Couldn't send the decision. Try again.");
    expect(input).toHaveValue('  Use names  ');
    await user.click(submit);

    expect(send.mock.calls).toEqual([
      [{ approve: false, comment: 'Use names' }],
      [{ approve: false, comment: 'Use names' }],
    ]);
  });

  it.each([
    {
      title: 'accepts the proposed plan',
      Card: TrainerPlanCard,
      card: plan,
      action: 'Create and test',
      answer: { approve: true },
    },
    ...(['Take this agent', 'Create a new one'] as const).map((action) => ({
      title: action,
      Card: OfferCard,
      card: offer,
      action,
      answer: { approve: action === 'Take this agent' },
    })),
  ])('$title', async ({ Card, card, action, answer }) => {
    const send = vi.fn().mockResolvedValue(undefined);
    show(Card, card, send);
    await userEvent.setup().click(screen.getByRole('button', { name: action }));
    expect(send).toHaveBeenCalledExactlyOnceWith(answer);
  });
});
