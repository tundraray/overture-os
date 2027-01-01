import preview from '#.storybook/preview';
import { useState } from 'react';

import { QuestionFlow, type FlowStep } from '@ui/elements/question-flow';

const LABELS = ['Service', 'Period', 'Report', 'Review'];

type DemoProps = { initial?: number; labels?: string[] };

function Demo({ initial = 1, labels = LABELS }: DemoProps) {
  const [current, setCurrent] = useState(initial);

  const steps: FlowStep[] = labels.map((label, index) => {
    const passed = index % 2 === 0 ? 'answered' : 'unanswered';
    const state = index > Math.max(current, initial) ? 'future' : passed;

    return {
      label,
      name: `${label}, step ${index + 1} of ${labels.length}`,
      state: index === current ? 'current' : state,
    };
  });

  return (
    <div className="bg-approval-subtle max-w-lg p-3">
      <QuestionFlow
        steps={steps}
        current={current}
        listLabel="Steps"
        onOpen={setCurrent}
      />
    </div>
  );
}

const meta = preview.meta({
  title: 'Blocks/Questions and forms/Question flow',
  parameters: {
    docs: {
      description: {
        component:
          'The progress of a form of several steps: a line filled up to the current step, the chips of the steps and "N / M". A form of one step has none. A passed chip opens its step; a step not reached yet cannot be opened. The chips are a `tablist` with one Tab stop, ←/→ move between the chips that open, Enter and Space open; a chip is named by its label, its place and whether it is answered. The line is hidden from the screen reader. Below 480 px only the line stays, and the heading of the step carries the counter.',
      },
    },
  },
});

export const SecondStep = meta.story({ render: () => <Demo /> });

export const LastStep = meta.story({ render: () => <Demo initial={3} /> });

export const LongLabels = meta.story({
  render: () => (
    <Demo
      labels={[
        'The service that failed',
        'The period of the logs to read',
        'What to add to the report',
        'Review',
      ]}
    />
  ),
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  render: () => <Demo />,
});
