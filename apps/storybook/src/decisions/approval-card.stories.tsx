import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import {
  ApprovalActions,
  ApprovalCardSummary,
} from '@ui/elements/approval-card';

const answer = (label: string, pressed = false) => ({
  label,
  pressed,
  onClick: fn(),
});

const meta = preview.meta({
  title: 'Blocks/Decision cards/Approval card',
  component: ApprovalActions,
  args: {
    allowOnce: answer('Approve'),
    deny: answer('Reject'),
    busy: false,
  },
  render: (args) => (
    <div className="flex max-w-lg flex-wrap items-center gap-2">
      <ApprovalActions {...args} />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component:
          'The row of answers of a confirmation: allow once first, "always allow" only where the request takes it, refuse last. While an answer is sent all are unavailable and the pressed one shows a spinner at the same width. When the call belongs to another computer the answers stay in the Tab order and do nothing, with the reason as their description.',
      },
    },
  },
});

export const TwoAnswers = meta.story();

export const ThreeAnswers = meta.story({
  args: { alwaysAllow: answer('Allow in this conversation') },
});

export const Sending = meta.story({
  args: { busy: true, allowOnce: answer('Approve', true) },
});

export const AnotherComputer = meta.story({
  args: { elsewhere: true },
});

export const Summary = meta.story({
  render: () => (
    <div className="flex max-w-lg flex-col gap-2 text-ui">
      <ApprovalCardSummary
        title={
          <span className="text-foreground font-medium">
            Create an incident note
          </span>
        }
        subtitle="create_incident_note · backoffice"
      >
        <p>The details of the request.</p>
      </ApprovalCardSummary>
    </div>
  ),
});
