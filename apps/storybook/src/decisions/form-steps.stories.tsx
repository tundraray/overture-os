import preview from '#.storybook/preview';
import { useState } from 'react';

import type { ChoiceStep } from '@overture-os/contracts';

import { initialDraft, type FormDraft } from '@ui/question-form';
import { ChoiceStepBody, ReviewStepBody } from '@ui/question-form/form-steps';

import { SEVERAL_ANSWERS, SEVERAL_STEPS } from './question-forms';

type DemoProps = {
  step: ChoiceStep;
  initial?: FormDraft['choices'][string];
  disabled?: boolean;
  place?: { number: number; total: number };
};

function Choice({ step, initial, disabled = false, place }: DemoProps) {
  const [draft, setDraft] = useState(initial);
  return (
    <div className="max-w-lg">
      <ChoiceStepBody
        step={step}
        headed
        place={place ?? null}
        draft={draft}
        disabled={disabled}
        onChange={setDraft}
        onPick={() => undefined}
      />
    </div>
  );
}

const choiceOf = (form: typeof SEVERAL_STEPS): ChoiceStep => {
  const [step] = form.steps;
  if (step?.kind !== 'choice') throw new Error('The first step has options.');

  return step;
};

const ONE = choiceOf(SEVERAL_STEPS);
const SEVERAL = choiceOf(SEVERAL_ANSWERS);

const meta = preview.meta({
  title: 'Blocks/Questions and forms/Form steps',
  component: ChoiceStepBody,
  args: {
    step: ONE,
    headed: true,
    place: null,
    draft: undefined,
    disabled: false,
    onChange: () => undefined,
    onPick: () => undefined,
  },
  parameters: {
    docs: {
      description: {
        component:
          'A step with options and the "Review" step. The question is the legend of a `fieldset`, the mark of a step with several answers belongs to its description. Choosing "Other" focuses its field, typing in it chooses it; text typed there stays, muted and unsent, when another option is chosen. At the limit of choices the rest are unavailable until one is unchecked. "Review" has a row per step with options and per field, each with "Edit" named after it; an answer of several lines shows its first line.',
      },
    },
  },
});

export const OneAnswer = meta.story({ render: () => <Choice step={ONE} /> });

export const OtherChosen = meta.story({
  render: () => (
    <Choice
      step={ONE}
      initial={{
        selected: [],
        otherChosen: true,
        otherText: 'The billing service',
      }}
    />
  ),
});

export const AtTheLimit = meta.story({
  render: () => (
    <Choice
      step={SEVERAL}
      initial={{
        selected: ['Logs', 'Tickets'],
        otherChosen: false,
        otherText: '',
      }}
    />
  ),
});

export const Disabled = meta.story({
  render: () => <Choice step={ONE} disabled />,
});

export const Review = meta.story({
  render: () => (
    <div className="max-w-lg">
      <ReviewStepBody
        form={SEVERAL_STEPS}
        place={{ number: 4, total: 4 }}
        answers={{
          values: {
            ...initialDraft(SEVERAL_STEPS).fields,
            service: ['payments'],
            email: 'b.kim@corp.example',
          },
          other: {},
        }}
        disabled={false}
        onEdit={() => undefined}
      />
    </div>
  ),
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  render: () => <Choice step={ONE} place={{ number: 2, total: 4 }} />,
});
