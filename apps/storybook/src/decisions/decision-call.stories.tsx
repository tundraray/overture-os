import preview from '#.storybook/preview';

import { CanCallList, StepsBody } from '@ui/elements/decision-call';

const meta = preview.meta({
  title: 'Blocks/Decision cards/Decision call',
  component: CanCallList,
  args: {
    items: [
      { name: 'create_incident_note', changes: true },
      { name: 'update_ticket', changes: true },
      { name: 'search_logs', changes: false },
    ],
  },
  render: (args) => (
    <div className="max-w-lg">
      <CanCallList {...args} />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component:
          'What a card shows beside the arguments. "Can call" is the list of a code run, made by the platform from the script and not by the model: changing tools first, then reading ones, never cut or folded. The word "changes" or "reads" carries the mark; weight only helps. A run that names no tool says so in one line. "Steps" is the numbered body of a proposed order of actions.',
      },
    },
  },
});

export const CanCall = meta.story();

export const LongToolName = meta.story({
  args: {
    items: [{ name: `export_${'payments_'.repeat(12)}report`, changes: true }],
  },
});

export const NoTools = meta.story({ args: { items: [] } });

export const Steps = meta.story({
  render: () => (
    <div className="flex max-w-lg flex-col gap-2">
      <StepsBody
        title="Proposed steps"
        steps={[
          'Find the failed payments of the last day.',
          'Create one incident ticket with their list.',
        ]}
      />
    </div>
  ),
});
