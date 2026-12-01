// agent-guidance / web - the question card and the personal instruction card (RTL; the card's `onDecide` is its only way out).
// UXRD: docs/features/agent-guidance/uxrd.md v1.2 (KD-3, MC-2, MC-3, Screen 2). Design Doc: design-web.md v1.2 (DC-1, KD-4, KD-8).
//
// Not tested here: the conversion of the marks into `answers` (question-answers.test.ts), the server's check of `answers`
// (apps/api).

import type { ReactElement } from 'react';
import { fireEvent, render, screen, within } from '@/test/render';
import userEvent from '@testing-library/user-event';
import {
  AGENTS_QUESTION_CONFIRMATION,
  DecisionRequestSchema,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  INSTRUCTIONS_MAX_LENGTH,
  type DecisionRequest,
} from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import { confirmation } from '@/test/fixtures';
import { WaitingFrameContext } from './card-parts';
import { InstructionsCard } from './instructions-card';
import { QuestionCard } from './question-card';

/** A card as the open card of the waiting stack shows it. */
const inStack = (card: ReactElement) => (
  <WaitingFrameContext.Provider
    value={{ head: null, expanded: true, bodyId: 'body' }}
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
    if (state.refuse) throw new Error('400 answers_mismatch');
  };
  return { sent, state, onDecide };
}

describe('QuestionCard (QC-01, KD-3)', () => {
  // AC-09.2, DC-1, MC-2, MC-3. Catches: «Answer» that sends an empty card as an answer (the agent reads "answered" with
  //   nothing in it); answers that lose a question's place (the server answers 400 `answers_mismatch`); a refusal that
  //   closes the card or wipes the marks; «Skip» that sends `answers` (the card would read «Answered»).
  it('«Answer» waits for one answer, sends an answer per question, keeps the card after a refusal; «Skip» sends no answers', async () => {
    const { sent, state, onDecide } = decisions();
    const option = (label: string) => ({
      label,
      description: `About ${label}`,
    });
    const user = userEvent.setup();
    render(
      inStack(
        <QuestionCard
          byChat
          onDecide={onDecide}
          confirmation={confirmation({
            decisionId: 'q1',
            kind: AGENTS_QUESTION_CONFIRMATION,
            tool: 'ask_user',
            server: null,
            content: {
              questions: [
                {
                  question: 'Which service should I review?',
                  options: [option('payments'), option('checkout')],
                  multiSelect: false,
                },
                {
                  question: 'What should go into the report?',
                  options: [option('Chart'), option('Top errors')],
                  multiSelect: true,
                },
              ],
            },
          })}
        />,
      ),
    );
    const answer = screen.getByRole('button', { name: 'Answer' });

    // Nothing marked: the button is in the Tab order, says why it is unavailable and sends nothing
    expect(answer).toHaveAttribute('aria-disabled', 'true');
    expect(answer).toBeEnabled();
    expect(answer).toHaveAccessibleDescription(
      'Choose an answer to at least one question or press “Skip”',
    );
    await user.click(answer);
    expect(sent).toEqual([]);

    // One question answered: the summary names the other, the request carries both in order; the server refuses
    await user.click(screen.getByRole('radio', { name: /checkout/ }));
    expect(answer).not.toHaveAttribute('aria-disabled');
    expect(answer).toHaveAccessibleDescription(
      'No answer: question 2 — the agent decides itself',
    );
    state.refuse = true;
    await user.click(answer);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't send the answer. Try again.",
    );
    expect(sent).toEqual([
      {
        approve: true,
        answers: [
          { selected: ['checkout'], other: null },
          { selected: [], other: null },
        ],
      },
    ]);
    expect(screen.getByRole('radio', { name: /checkout/ })).toBeChecked();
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
  // AC-06.x (the employee edits the proposed instruction), KD-4. Catches: a text over the limit sent to the server (a 400
  //   the card shows as a send failure, with no word about the length); an approval that carries the proposed text
  //   instead of the edited one (the agent's version is saved against the employee's will).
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
});
