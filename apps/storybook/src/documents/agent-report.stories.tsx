import preview from '#.storybook/preview';
import { BotIcon } from 'lucide-react';

import { AgentHandoff } from '@ui/shared/agent-handoff';
import { SubagentList } from '@ui/shared/subagent-list';
import { documentHandler, ownerDocument } from '../testing/documents';

import { DocumentStory, pressIn, proposed } from './harness';

const HANDOFF = {
  agentId: 'a1',
  Icon: BotIcon,
  from: 'Collect the logs',
  to: 'Chat',
  meta: '9 calls · 3 min 40 s · 14:24',
  toggleLabel: 'Report of the agent «Collect the logs»',
  openLabel: 'Open chat',
  openAriaLabel: 'Open chat: Collect the logs',
  description: 'Completed. Report for «Chat». 9 calls · 3 min 40 s · 14:24',
  report: (
    <p className="text-reading">
      The gateway answered in 31 seconds, and the checkout waits for 30. The
      logs of the night are in the{' '}
      <a href="https://example.com/logs">log search</a>.
    </p>
  ),
};

/** Opens the report, as a press on the row does. */
const openReport = async ({
  canvasElement,
}: {
  canvasElement: HTMLElement;
}) => {
  await pressIn(canvasElement, '[data-slot="agent-handoff-trigger"]');
};

const meta = preview.meta({
  title: 'Blocks/Sub-agents/Agent report',
  component: AgentHandoff,
  args: { ...HANDOFF, onOpen: () => undefined },
  // The list draws the frame of the item.
  render: ({ onOpen, ...handoff }) => (
    <SubagentList
      aria-label="Agents"
      items={[{ kind: 'handoff', key: handoff.agentId, handoff }]}
      onOpen={onOpen}
    />
  ),
  parameters: {
    docs: {
      description: {
        component: [
          'A report is the last message an agent ended its work with. In the feed of whoever launched it, an agent that completed stands in the subagent block as a **handoff**: from whom to whom and a line about the work. An agent in any other status is a row of the list. The whole report is also read in the agent’s chat, a tab of the side panel.',
          '',
          '**Text.** A folded handoff shows none of the report, not even its start. No tokens, cost or approval statuses. The name of the agent is the description of its task as the launch gave it, never the name of a library record. An empty report reads as one line saying there is none.',
          '',
          '**Keyboard.** Three stops of Tab: the row, the pill with the agent’s name, “Open chat”; open, the links of the report follow. Enter or Space on the row open and fold it and focus stays there; Enter on the pill or “Open chat” opens the agent’s chat. A press on the report itself does not fold it.',
          '',
          '**Screen reader.** The row is a button named “Report of the agent «{name}»” with `aria-expanded`, described by the status, the receiver and the line about the work. “Open chat: {name}” keeps its name when only its icon is left on a narrow screen. A handoff is not announced: the screen announces that the agent finished.',
          '',
          '**The document tab** (stories “Tab …”) is an `article` named by the document’s title: title, description, actions, the block of a proposal, the text. Tab walks the actions, “Review changes”, the text and the save row. A view opened inside it (comments, proposal, versions) takes focus on its heading; back on the document, focus returns to the button the view was opened from, and after a decision or a restore to “Versions”. The block of a proposal is a region named by it. An unsaved edit waits while another view is open. A proposal that arrives moves no focus and is announced politely; “Writing” and the text the agent adds are not announced.',
        ].join('\n'),
      },
    },
  },
});

export const Folded = meta.story();

export const Open = meta.story({ play: openReport });

export const NoReport = meta.story({
  args: { report: <p className="text-reading">No report.</p> },
  play: openReport,
});

export const LongName = meta.story({
  args: {
    from: 'Collect the logs of every payment service for the whole third week of December',
  },
});

export const Narrow = meta.story({
  args: LongName.input.args,
  globals: { viewport: { value: 'mobile2' } },
});

export const TabWithProposal = meta.story({
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
  render: () => <DocumentStory />,
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(proposed()));
  },
});

export const TabWriting = meta.story({
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
  render: () => <DocumentStory />,
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(ownerDocument({ writing: true })));
  },
});
