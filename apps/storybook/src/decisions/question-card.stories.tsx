import preview from '#.storybook/preview';

import { ApiRequestError } from '@overture-os/client';
import type { Form } from '@overture-os/contracts';
import { confirmation } from '@overture-os/contracts/testing';

import {
  ElicitationCard,
  QuestionCard,
} from '@ui/features/chat/cards/question-card';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { startingWith, text } from '../testing/play';

import {
  FIELDS,
  ONE_CHOICE,
  SEVERAL_ANSWERS,
  SEVERAL_STEPS,
} from './question-forms';
import { pending, refused, Stacked, taken } from './stack';

const question = (decisionId: string, form: Form, elsewhere = false) =>
  confirmation({
    decisionId,
    description: 'Log collection',
    kind: 'agents.question',
    tool: 'ask_user',
    server: null,
    content: form,
    ...(elsewhere && { otherDesktop: true }),
  });

const elicitation = confirmation({
  decisionId: 'e1',
  description: 'Chat',
  kind: 'agents.elicitation',
  tool: 'create_issue',
  toolTitle: 'Create an issue',
  server: 'tracker',
  serverUrl: 'https://tracker.corp.example/mcp',
  serverMessage: 'Name the project and the assignee to create the issue.',
  content: FIELDS,
});

/** The server refuses the value of a field. */
const refusedValue = () =>
  Promise.reject(
    new ApiRequestError({
      kind: 'http',
      method: 'POST',
      path: '/api/decisions/q',
      status: 400,
      violations: [{ id: 'email', kind: 'bad_format' }],
    }),
  );

const meta = preview.meta({
  title: 'Blocks/Questions and forms/Question card',
  component: QuestionCard,
  args: {
    confirmation: question('q1', ONE_CHOICE),
    byChat: false,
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
      card={QuestionCard}
      confirmation={asked}
      onDecide={onDecide}
    />
  ),
  parameters: {
    docs: {
      description: {
        component: [
          'An agent asks when it cannot choose by itself: with options, with fields (text, number, date, list, checkbox) or both, step by step. An MCP server asks for missing data in the middle of its tool\'s call with the same form. Until there is an answer the agent or the call waits; the answer given in one copy closes the others. After an answer to an agent the row of the call in the feed becomes a receipt: "You answered: ..." with the answers of the steps, opening into question and answer pairs; "You skipped the question" or "Not needed" otherwise. A server\'s request leaves no receipt.',
          '**Steps.** One to four steps; a step is one question with two to six options and "Other", or one group of one to three sections of fields, at most twelve fields in the form. Several steps show one at a time with a line of progress and chips, and "Review" at the end. Picking the only answer of a step moves on by itself; several answers and "Other" wait for "Next". A form of one step never sends on a pick: a slip of the mouse would cost the agent a turn.',
          '**Buttons.** "Back" from the second step; "Skip" for a question, "Don\'t send" for a server; the main button is "Next", "Answer" or "Send". "Skip" is always available. "Answer" is unavailable, with the reason, until at least one step has an answer. "Next" and "Send" are always available: a press with errors shows them all, counts them in the row and focuses the first wrong field. A step with options may stay without an answer: it is not an error, and the agent decides. A field is checked when focus leaves it after the first input, not while typing. What is typed and not sent does not survive a reload; folding keeps it. A card answered or closed elsewhere leaves without an error line.',
          '**Text.** Questions, labels, descriptions, hints and the server\'s message show as they came: not translated, not cut. Only the step chips and the server\'s address are cut, with the whole text in a tooltip. An optional field is marked "optional", a required one is not marked. A default value stands in the input as text, not as a placeholder.',
          '**Keyboard.** Tab: the link of the source, the chips as one stop, the options (a radio group is one stop, arrows choose) or the fields, then the buttons. 1–9 pick an option while focus is in the card and not in a text field; the digit of "Other" focuses its field. Enter outside a text field and in a one-line field presses the main button; in a multiline field it breaks the line; Shift+Enter breaks the line in "Other". Ctrl+Enter and ⌘+Enter press the main button from anywhere in the card. Alt+← goes back. Esc folds the card and focuses the message field, after closing an open calendar or list; it never skips or refuses. Key plates show only to a fine pointer, are hidden from the screen reader, and the keys are in `aria-keyshortcuts`.',
          '**Focus and announcements.** The card takes no focus when it appears. Opening it by its head, and changing a step, focus the first option or field, on "Review" the main button. A step change is announced politely as "Step N of M: heading"; a press with errors announces their count; a failed send is one `alert`.',
          '**Accessibility.** A `group` named "Question from ..." or "Data request from server ...". Chips are a `tablist` of tabs named by label, place and whether answered, moved by ← and → and opened by Enter or Space; steps not reached are `aria-disabled`, and the line of progress is hidden from the screen reader. A step with options is a `fieldset` whose legend is the question; the field of "Other" is named after the step. A field has a `label`; its hint, "optional" and error are its description. The state of a choice is shown by the control mark, the tint only supports it.',
          '**Narrow screen.** A step with options stays in the stack with taller rows and no key hints. In a narrow card the chips give way to the counter of steps. A form with a step of three fields or more shows "N fields" and "Fill in", which opens the whole form in a bottom sheet: a `dialog` named by the title, focus on the first field, back to "Fill in" on closing; closing keeps what was typed.',
          '**Another computer.** A question of Codex or Claude Code made on another computer is read only: steps turn, the answer buttons are `aria-disabled` with the reason as their description.',
        ].join('\n\n'),
      },
    },
  },
});

export const OneStep = meta.story();

export const OptionPicked = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('radio', { name: /payments/ }),
    );
  },
});

export const SeveralAnswers = meta.story({
  args: { confirmation: question('q2', SEVERAL_ANSWERS) },
});

export const Fields = meta.story({
  args: { confirmation: question('q3', FIELDS) },
});

export const FieldErrors = meta.story({
  args: { confirmation: question('q4', FIELDS) },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('checkbox', { name: 'Tell the on-call' }),
    );

    await userEvent.click(
      canvas.getByRole('button', {
        name: startingWith(text('agents.question.answer')),
      }),
    );
  },
});

export const SeveralSteps = meta.story({
  args: { confirmation: question('q5', SEVERAL_STEPS) },
});

export const Review = meta.story({
  args: { confirmation: question('q6', SEVERAL_STEPS) },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('radio', { name: /payments/ }),
    );

    await userEvent.click(
      await canvas.findByRole('radio', { name: 'The last hour' }),
    );

    await canvas.findByRole('textbox', { name: 'Send it to' });

    await userEvent.click(
      canvas.getByRole('button', {
        name: startingWith(text('agents.question.next')),
      }),
    );
  },
});

export const Sending = meta.story({
  args: { onDecide: pending },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: text('agents.question.skip') }),
    );
  },
});

export const SendFailed = meta.story({
  args: { onDecide: refused },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: text('agents.question.skip') }),
    );
  },
});

export const ServerRefusedValue = meta.story({
  args: {
    confirmation: question('q7', SEVERAL_STEPS),
    onDecide: refusedValue,
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('radio', { name: /payments/ }),
    );

    await userEvent.click(
      await canvas.findByRole('radio', { name: 'The last hour' }),
    );

    await userEvent.type(
      await canvas.findByRole('textbox', { name: 'Send it to' }),
      'b.kim@corp.example{Enter}',
    );

    await userEvent.click(
      await canvas.findByRole('button', {
        name: startingWith(text('agents.question.answer')),
      }),
    );
  },
});

export const AnotherComputer = meta.story({
  args: { confirmation: question('q8', ONE_CHOICE, true) },
});

/** An MCP server asks for data in the middle of its tool's call. */
export const ServerRequest = meta.story({
  render: ({ onDecide }) => (
    <Stacked
      card={ElicitationCard}
      confirmation={elicitation}
      onDecide={onDecide}
    />
  ),
});

export const Narrow = meta.story({
  args: { confirmation: question('q9', ONE_CHOICE) },
  globals: { viewport: { value: 'mobile2' } },
});

export const NarrowFieldsInSheet = meta.story({
  args: { confirmation: question('q10', FIELDS) },
  globals: { viewport: { value: 'mobile2' } },
});

export const NarrowSheetOpen = meta.story({
  args: { confirmation: question('q11', FIELDS) },
  globals: { viewport: { value: 'mobile2' } },
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('agents.question.fillIn'),
      }),
    );
  },
});
