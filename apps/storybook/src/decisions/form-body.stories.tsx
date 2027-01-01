import preview from '#.storybook/preview';
import { useRef, useState } from 'react';

import type { Form } from '@overture-os/contracts';

import {
  draftViolations,
  formAnswers,
  FormBody,
  initialDraft,
  useFormSteps,
} from '@ui/question-form';

import { FIELDS, SEVERAL_STEPS } from './question-forms';

type DemoProps = { form: Form; busy?: boolean; failed?: boolean };

/** The body with its own draft, without the row of actions of a card. */
function Demo({ form, busy = false, failed = false }: DemoProps) {
  const [draft, setDraft] = useState(() => initialDraft(form));
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const answers = formAnswers(form, draft);
  const steps = useFormSteps(form, draftViolations(form, answers));

  return (
    <div className="bg-approval-subtle mx-auto flex max-w-2xl flex-col gap-2 p-3 text-ui">
      <FormBody
        form={form}
        kind="question"
        steps={steps}
        draft={draft}
        answers={answers}
        errors={{}}
        busy={busy}
        failed={failed}
        pinned={null}
        intro={null}
        outro={null}
        stepHeaded
        bodyRef={bodyRef}
        onDraftChange={setDraft}
        onFieldChange={(id, value) =>
          setDraft((was) => ({
            ...was,
            fields: { ...was.fields, [id]: value },
          }))
        }
        onFieldBlur={() => undefined}
      />
    </div>
  );
}

const meta = preview.meta({
  title: 'Blocks/Questions and forms/Form body',
  component: FormBody,
  parameters: {
    docs: {
      description: {
        component:
          'The body of a form card, the same in the stack and in the bottom sheet: the pinned line, the intro, the step chips, the shown step, whose height follows it, then the outro and the line of a failed send. Its rules are those of the question card.',
      },
    },
  },
});

export const Steps = meta.story({
  render: () => <Demo form={SEVERAL_STEPS} />,
});

export const Fields = meta.story({ render: () => <Demo form={FIELDS} /> });

export const Busy = meta.story({ render: () => <Demo form={FIELDS} busy /> });

export const SendFailed = meta.story({
  render: () => <Demo form={SEVERAL_STEPS} failed />,
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  render: () => <Demo form={SEVERAL_STEPS} />,
});
