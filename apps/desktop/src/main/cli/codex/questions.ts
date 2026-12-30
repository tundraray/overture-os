import {
  FormSchema,
  FORM_FIELDS_TITLE_MAX_LENGTH,
  type Form,
  type FormAnswers,
} from '@overture-os/contracts';

export type Question = {
  question: string;
  header: string;
  options: { label: string; description: string }[];
};

const clipped = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

const stepId = (index: number) => `question-${index + 1}`;
const fieldId = (index: number) => `answer-${index + 1}`;
const optionLabel = (label: string) => clipped(label, 80);

/** The program's questions as a form of Overture; `undefined` — a form cannot hold them. */
export function formOf(questions: readonly Question[]): Form | undefined {
  return FormSchema.safeParse({
    steps: questions.map(({ question, header, options }, index) => {
      const head = {
        id: stepId(index),
        header: clipped(header || question, 16),
      };
      if (options.length > 0)
        return {
          kind: 'choice',
          ...head,
          question: clipped(question, 500),
          options: options.map(({ label, description }) => ({
            label: optionLabel(label),
            ...(description && { description: clipped(description, 300) }),
          })),
        };
      const isLong = question.length > FORM_FIELDS_TITLE_MAX_LENGTH;
      return {
        kind: 'fields',
        ...head,
        title: clipped(question, FORM_FIELDS_TITLE_MAX_LENGTH),
        sections: [
          {
            fields: [
              {
                kind: 'multiline',
                id: fieldId(index),
                label: clipped(header || question, 60),
                ...(isLong && { hint: clipped(question, 200) }),
              },
            ],
          },
        ],
      };
    }),
  }).data;
}

/** The answers to the questions in their order; none — an empty list. */
export function answersOf(
  questions: readonly Question[],
  { values, other }: FormAnswers,
): string[][] {
  return questions.map(({ options }, index) => {
    const written = other[stepId(index)] ?? values[fieldId(index)];
    const chosen = [values[stepId(index)] ?? []].flat();
    return [
      ...options.flatMap(({ label }) =>
        chosen.includes(optionLabel(label)) ? [label] : [],
      ),
      ...(typeof written === 'string' && written !== '' ? [written] : []),
    ];
  });
}
