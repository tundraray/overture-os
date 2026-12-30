// agent-guidance / web - the question card and the personal instruction card (RTL; the card's `onDecide` is its only way out).
// UXRD: docs/features/agent-guidance/uxrd.md (MC-2, MC-3). Design Doc: docs/features/chat-forms/design.md (KD-1 – KD-3).
//
// Not tested here: the rule of the shared check (packages/contracts form.spec.ts), the server's check of `answers`
// (apps/api).

import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';

import { ApiRequestError } from '@overture-os/client';
import {
  AGENTS_QUESTION_CONFIRMATION,
  DecisionRequestSchema,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  INSTRUCTIONS_MAX_LENGTH,
  type DecisionRequest,
} from '@overture-os/contracts';
import { confirmation } from '@overture-os/contracts/testing';

import { WaitingFrameContext } from '../../../card-parts';
import {
  fireEvent,
  render,
  screen,
  ShellServicesProvider,
  within,
} from '../../../test-support';

import { InstructionsCard } from './instructions-card';
import { QuestionCard } from './question-card';

/** A card as the open card of the waiting stack shows it. */
const inStack = (card: ReactElement) => (
  <WaitingFrameContext.Provider
    value={{
      head: null,
      matter: null,
      expanded: true,
      bodyId: 'body',
      fold: () => undefined,
    }}
  >
    {card}
  </WaitingFrameContext.Provider>
);

/** The decisions a card sent, and how the server answers the next one. */
function decisions() {
  const sent: DecisionRequest[] = [];
  const state = { refuse: false };
  const onDecide = async (decision: DecisionRequest): Promise<void> => {
    // What leaves the card must pass the contract as it is: no field is dropped or defaulted on the way.
    expect(DecisionRequestSchema.parse(decision)).toEqual(decision);
    sent.push(decision);
    if (state.refuse)
      throw new ApiRequestError({
        kind: 'http',
        method: 'POST',
        path: '/api/decisions/q1',
        status: 400,
        code: 'VALIDATION_FAILED',
        reason: 'answers_invalid',
        violations: [{ id: 'email', kind: 'bad_format' }],
      });
  };
  return { sent, state, onDecide };
}

describe('QuestionCard (chat-forms KD-1, KD-2)', () => {
  // AC-01.1, AC-01.2, AC-01.4, AC-02.1. Catches: a step that goes on with an empty required field (the agent reads a
  //   form without the value it asked for); answers that leave by step instead of in one decision, or lose a field's
  //   id or a number's type (the server answers 400); a 400 with violations that closes the card, wipes what was typed
  //   or shows only a line instead of the error under its field; «Skip» that sends `answers`.
  it('checks a step before it goes on, sends every answer by id from «Review», shows a refused field under itself; «Skip» sends no answers', async () => {
    const { sent, state, onDecide } = decisions();
    const user = userEvent.setup();
    render(
      <ShellServicesProvider>
        {inStack(
          <QuestionCard
            byChat
            onDecide={onDecide}
            confirmation={confirmation({
              decisionId: 'q1',
              kind: AGENTS_QUESTION_CONFIRMATION,
              tool: 'ask_user',
              server: null,
              content: {
                steps: [
                  {
                    kind: 'choice',
                    id: 'service',
                    header: 'Service',
                    question: 'Which service should I review?',
                    options: [{ label: 'payments' }, { label: 'checkout' }],
                  },
                  {
                    kind: 'fields',
                    id: 'details',
                    header: 'Details',
                    title: 'Ticket data',
                    sections: [
                      {
                        fields: [
                          {
                            kind: 'text',
                            id: 'email',
                            label: 'Email',
                            format: 'email',
                          },
                          {
                            kind: 'number',
                            id: 'orders',
                            label: 'Orders',
                            integer: true,
                            unit: 'pcs',
                            required: false,
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            })}
          />,
        )}
      </ShellServicesProvider>,
    );

    // A picked option of a one-answer step leads on by itself
    await user.click(screen.getByRole('radio', { name: 'checkout' }));
    expect(await screen.findByText('Ticket data')).toBeInTheDocument();

    // An empty required field holds the step: its error stands under it and takes the focus
    await user.click(screen.getByRole('button', { name: 'Next' }));
    const email = screen.getByRole('textbox', { name: 'Email' });
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveAccessibleDescription('Fill in this field');
    expect(email).toHaveFocus();
    expect(screen.queryByText('Check your answers')).not.toBeInTheDocument();

    await user.type(email, 'b.kim@corp.example');
    await user.type(screen.getByRole('textbox', { name: 'Orders' }), '12');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Check your answers')).toBeInTheDocument();
    expect(screen.getByText('12 pcs')).toBeInTheDocument();

    // The server refuses a value: the card goes back to its field and keeps everything typed
    state.refuse = true;
    await user.click(screen.getByRole('button', { name: 'Answer' }));
    expect(sent).toEqual([
      {
        approve: true,
        answers: {
          values: {
            service: ['checkout'],
            email: 'b.kim@corp.example',
            orders: 12,
          },
          other: {},
        },
      },
    ]);
    const refused = await screen.findByRole('textbox', { name: 'Email' });
    expect(refused).toHaveValue('b.kim@corp.example');
    expect(refused).toHaveAccessibleDescription('Enter an email address');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: 'Question from the chat' }),
    ).toHaveAttribute('data-state', 'open');

    // «Skip» is an approval without `answers`
    state.refuse = false;
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(sent[1]).toEqual({ approve: true });
  });
});

describe('InstructionsCard (PI-01, KD-8)', () => {
  // AC-06.x (the user edits the proposed instruction), KD-4. Catches: a text over the limit sent to the server (a 400
  //   the card shows as a send failure, with no word about the length); an approval that carries the proposed text
  //   instead of the edited one (the agent's version is saved against the user's will).
  it('a draft over the limit shows the field error and sends nothing; the edited text is what the approval carries', async () => {
    const { sent, onDecide } = decisions();
    const user = userEvent.setup();
    render(
      inStack(
        <InstructionsCard
          byChat
          onDecide={onDecide}
          confirmation={confirmation({
            decisionId: 'i1',
            agentId: 'root',
            kind: IDENTITY_INSTRUCTIONS_CONFIRMATION,
            tool: 'set_personal_instructions',
            server: null,
            args: { text: 'Answer in detail.' },
            content: { text: 'Answer in detail.' },
          })}
        />,
      ),
    );
    const card = within(screen.getByRole('group'));

    await user.click(card.getByRole('button', { name: 'Edit' }));
    const field = card.getByRole('textbox', { name: 'How to work with me' });
    expect(field).toHaveValue('Answer in detail.');
    fireEvent.change(field, {
      target: { value: 'x'.repeat(INSTRUCTIONS_MAX_LENGTH + 3) },
    });
    await user.click(card.getByRole('button', { name: 'Save with edits' }));

    expect(sent).toEqual([]);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(/Shorten the text by 3/);
    expect(field).toHaveFocus();

    fireEvent.change(field, { target: { value: 'Answer briefly.' } });
    expect(field).not.toHaveAttribute('aria-invalid');
    await user.click(card.getByRole('button', { name: 'Save with edits' }));

    expect(sent).toEqual([
      { approve: true, args: { text: 'Answer briefly.' } },
    ]);
  });

  // Catches: «Decline» that sends the proposed text along with the refusal.
  it('«Decline» refuses without the text', async () => {
    const { sent, onDecide } = decisions();
    render(
      inStack(
        <InstructionsCard
          byChat
          onDecide={onDecide}
          confirmation={confirmation({
            decisionId: 'i2',
            kind: IDENTITY_INSTRUCTIONS_CONFIRMATION,
            tool: 'set_personal_instructions',
            server: null,
            content: { text: 'Keep notes short.' },
          })}
        />,
      ),
    );
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Decline' }));
    expect(sent).toEqual([{ approve: false }]);
  });
});
