import type { Logger } from '@overture-os/common';
import {
  AGENTS_QUESTION_CONFIRMATION,
  ASK_USER_TOOL,
  type ChoiceStep,
  type Form,
  type FormAnswers,
  type FormField,
  formFields,
  FormSchema,
  type FormValue,
  isFormValueEmpty,
} from '@overture-os/contracts';

import type { OutsideAgentTool } from './tool';

const DESCRIPTION = [
  'Ask the user you work for, when the work depends on a choice or data only they can give and guessing would likely be wrong. Ask only what you cannot find out yourself, and ask all you need in one call.',
  'The form has one to four steps; several steps show one at a time, one step shows all at once. Pick the step kind:',
  '- choice: one question with two to six short options (multiSelect for several); the user may also write their own answer.',
  '- fields: values to type in, grouped in sections. Field kinds: text (one line; format email or url), multiline (longer text), number (integer, min, max, unit), date (withTime for a time too), select (a list of options; multi for several), checkbox (yes or no). Fields are required unless required is false; give a default when you can guess well.',
  'The call returns the answers. A step or field the user did not answer, or a run where nobody can answer, means you act on your best judgment.',
].join('\n');

/** What the model reads when the call ran without anyone to answer (agent-guidance KD-2, AC-02.1, AC-02.2). */
const NOBODY_TEXT =
  'Nobody can answer questions in this run. Act on your best judgment and list the assumptions you made in your answer.';

/** Added when at least one step or field stayed without an answer (AC-01.3). */
const UNANSWERED_RULE =
  'For each question or field without an answer, act on your best judgment and name your assumptions in your answer.';

const NO_ANSWER = 'no answer';

/** A choice step's answer as text: the chosen labels and the user's own one; `null` — none. */
function choiceText(
  step: ChoiceStep,
  answers: FormAnswers | null,
): string | null {
  const value = answers?.values[step.id];
  const other = answers?.other[step.id];
  const parts = [
    ...(Array.isArray(value) ? value : []),
    ...(other === undefined ? [] : [`own answer: ${other}`]),
  ];
  return parts.length === 0 ? null : parts.join('; ');
}

/** A field's answer as text (AC-01.3): `42 kg`, `2026-12-15`, `yes`; `null` — none. */
function fieldText(
  field: FormField,
  value: FormValue | undefined,
): string | null {
  if (isFormValueEmpty(value)) return null;
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (Array.isArray(value)) return value.join('; ');
  if (typeof value === 'number')
    return field.kind === 'number' && field.unit !== undefined
      ? `${value} ${field.unit}`
      : String(value);
  return value;
}

/**
 * The result of an answered or skipped card (Flow 1): each step in order — a choice step's question with its
 * answer, a fields step's title with each field and its value — «no answer» for the empty ones, then the rule for
 * the unanswered when there are any.
 */
function answersText(form: Form, answers: FormAnswers | null): string {
  let unanswered = false;
  const shown = (text: string | null) => {
    if (text === null) unanswered = true;
    return text ?? NO_ANSWER;
  };
  const lines = form.steps.flatMap((step, index) => {
    const head = `${index + 1}. ${step.header}`;
    if (step.kind === 'choice')
      return [
        `${head}: ${step.question}`,
        `Answer: ${shown(choiceText(step, answers))}`,
      ];
    return [
      `${head}: ${step.title}`,
      ...step.sections.flatMap((section) =>
        section.fields.map(
          (field) =>
            `- ${field.label}: ${shown(fieldText(field, answers?.values[field.id]))}`,
        ),
      ),
    ];
  });
  return [
    'The user answered:',
    ...lines,
    ...(unanswered ? [UNANSWERED_RULE] : []),
  ].join('\n');
}

/** How many choice steps and fields carry an answer. */
function answeredCount(form: Form, answers: FormAnswers): number {
  const choices = form.steps.filter(
    (step): step is ChoiceStep => step.kind === 'choice',
  );
  return (
    choices.filter((step) => choiceText(step, answers) !== null).length +
    formFields(form).filter(
      (field) => !isFormValueEmpty(answers.values[field.id]),
    ).length
  );
}

/**
 * `ask_user` (chat-forms design.md, KD-1, Flow 1; agent-guidance KD-2): a card of the kind `agents.question` whose
 * content is the form of the arguments, never edited. The call runs on the user's decision with his answers
 * (`answers` of the input; `null` — he skipped the card), or without a decision when nobody can answer — a
 * training tree, a schedule's run — and then tells the model to act on its own. The answers stay out of the log:
 * only the counts of steps, fields and answered go there.
 */
export function createAskUserTool(deps: {
  readonly logger: Logger;
}): OutsideAgentTool<Form> {
  const logger = deps.logger.child({ service: 'agents.questions' });
  return {
    name: ASK_USER_TOOL,
    readOnly: true,
    description: DESCRIPTION,
    argsSchema: FormSchema,
    mode: 'outside',
    confirmation: {
      kind: AGENTS_QUESTION_CONFIRMATION,
      content: (args) => args,
      editableArgs: false,
    },
    async execute({ args, caller, callId, answers }) {
      const decided = answers !== undefined;
      logger.info('questions closed', {
        agentId: caller.agentId,
        rootId: caller.rootId,
        ownerId: caller.ownerId,
        callId,
        steps: args.steps.length,
        fields: formFields(args).length,
        decided,
        answered: answers == null ? 0 : answeredCount(args, answers),
      });
      return {
        kind: 'done',
        outcome: 'success',
        text: decided ? answersText(args, answers) : NOBODY_TEXT,
      };
    },
  };
}
