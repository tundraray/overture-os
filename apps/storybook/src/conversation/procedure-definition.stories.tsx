import preview from '#.storybook/preview';

import { ProcedureDefinitionSchema } from '@overture-os/contracts';

import { ProcedureDefinitionView } from '@ui/elements/procedure-definition';

const PROCEDURE = ProcedureDefinitionSchema.parse({
  name: 'weekly_review',
  description: 'Collect the errors of the week and write the review.',
  inputs: [{ name: 'week', type: 'string', description: 'The week to review' }],
  operations: [
    {
      id: 'collect',
      kind: 'script',
      script: 'collect_errors',
      inputs: [{ name: 'week', from: { kind: 'input', field: 'week' } }],
    },
    {
      id: 'review',
      kind: 'task',
      subagent: 'Analyst',
      instruction: 'Find the causes and write one page.',
      inputs: [
        {
          name: 'errors',
          from: { kind: 'operation', operationId: 'collect', field: 'errors' },
        },
      ],
      outputs: [
        { name: 'review', type: 'string', description: 'The written review' },
      ],
    },
  ],
  completion: {
    outputs: [
      {
        name: 'review',
        from: { kind: 'operation', operationId: 'review', field: 'review' },
      },
    ],
    evidence: [{ kind: 'operation_result', operationId: 'review' }],
  },
});

const meta = preview.meta({
  title: 'Blocks/Agent steps/Procedure definition',
  component: ProcedureDefinitionView,
  args: { procedure: PROCEDURE },
  parameters: {
    docs: {
      description: {
        component:
          "One version's procedure of a deep agent: a native disclosure, closed at first; Enter and Space open it.",
      },
    },
  },
});

export const Closed = meta.story();

export const Open = meta.story({
  args: { mark: 'changed' },
  play: async ({ canvasElement, userEvent }) => {
    const summary = canvasElement.querySelector('summary');
    if (summary) await userEvent.click(summary);
  },
});
