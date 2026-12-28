import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test/render';
import { confirmation, fixtureId } from '@/test/fixtures';
import { ConversationWaitingStack } from '@overture-os/ui';
import {
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  TRAINER_PLAN_CONFIRMATION,
  TRAINER_OFFER_CONFIRMATION,
  type Confirmation,
  type DecisionRequest,
} from '@overture-os/contracts';

function show(
  card: Confirmation,
  onDecide: (id: string, answer: DecisionRequest) => Promise<void>,
) {
  return render(
    <ConversationWaitingStack
      logger={console}
      rootAgentId="root"
      area={createRef()}
      decisions={[card]}
      onDecide={onDecide}
      trainingCapUsd={12}
      readBriefLearning={async () => false}
      readRecordNames={async () => ({})}
      renderOfferedRecord={(agent) => (
        <a href={'/library/' + agent.id}>{agent.name}</a>
      )}
      renderConnect={() => null}
    />,
  );
}
const plan = () =>
  confirmation({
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
describe('training and instruction decisions in the native conversation stack', () => {
  it('sends trimmed feedback to the trainer and keeps it available after a refusal', async () => {
    const send = vi
      .fn<(id: string, answer: DecisionRequest) => Promise<void>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);
    const user = userEvent.setup();
    show(plan(), send);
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
      ['plan', { approve: false, comment: 'Use names' }],
      ['plan', { approve: false, comment: 'Use names' }],
    ]);
  });

  it.each([
    {
      title: 'accepts the proposed plan',
      card: plan(),
      action: 'Create and test',
      answer: { approve: true },
    },
    ...(['Take this agent', 'Create a new one'] as const).map((action) => ({
      title: action,
      action,
      card: confirmation({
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
      }),
      answer: { approve: action === 'Take this agent' },
    })),
    {
      title: 'declines a personal instruction without writing its text',
      card: confirmation({
        decisionId: 'instructions',
        kind: IDENTITY_INSTRUCTIONS_CONFIRMATION,
        tool: 'set_personal_instructions',
        server: null,
        content: { text: 'Keep notes short.' },
      }),
      action: 'Decline',
      answer: { approve: false },
    },
  ])('$title', async ({ card, action, answer }) => {
    const send = vi.fn().mockResolvedValue(undefined);
    show(card, send);
    await userEvent.setup().click(screen.getByRole('button', { name: action }));
    expect(send).toHaveBeenCalledExactlyOnceWith(card.decisionId, answer);
  });
});
