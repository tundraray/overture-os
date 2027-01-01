import preview from '#.storybook/preview';
import { useRef } from 'react';
import { fn } from 'storybook/test';

import type { AgentPageView } from '@overture-os/contracts';
import { agentPageView } from '@overture-os/contracts/testing';

import {
  AgentControlButton,
  agentControlOf,
  AgentHeader,
} from '@ui/elements/agent-controls';

const meta = preview.meta({
  title: 'Blocks/Sub-agents/Agent controls',
  parameters: {
    docs: {
      description: {
        component: [
          "The header of an agent's chat: its name, status and the one control the status allows, stop or restart.",
          '',
          '- Narrower than 448 px the control moves into the "…" menu, and its hint is written under the label: touch has no tooltip.',
          '- A blocked control is disabled and its hint is the description of the button.',
          '- Inside a training only the trainer of a test run has a control, "Stop".',
          '- The title can take focus, so a screen can move to it after the tab changes.',
        ].join('\n'),
      },
    },
  },
});

type HeaderProps = {
  status: AgentPageView['agent']['status'];
  hint?: string;
  title?: string;
};

function Header({ status, hint, title = 'Log review' }: HeaderProps) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const { agent } = agentPageView({ agent: { status } });

  return (
    <AgentHeader agent={agent} title={title} titleRef={titleRef}>
      <AgentControlButton
        control={agentControlOf(status, null)}
        hint={hint === undefined ? null : { text: hint, blocked: true }}
        onControl={fn()}
      />
    </AgentHeader>
  );
}

export const Working = meta.story({
  render: () => <Header status="working" />,
});
export const Failed = meta.story({
  render: () => <Header status="failed" />,
});
export const Blocked = meta.story({
  render: () => (
    <Header
      status="completed"
      hint="The parent agent has finished, so this one cannot restart"
    />
  ),
});

export const Narrow = meta.story({
  render: () => (
    <Header
      status="working"
      title="Look for every slow request of the checkout service last night"
    />
  ),
  globals: { viewport: { value: 'mobile2' } },
});
