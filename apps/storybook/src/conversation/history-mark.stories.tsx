import preview from '#.storybook/preview';

import { FIXTURE_TIME } from '@overture-os/contracts/testing';

import {
  COMPACTING_ICON,
  HistoryMark,
  MarkLine,
} from '@ui/elements/history-mark';

const meta = preview.meta({
  title: 'Blocks/Chat notices/History mark',
  component: HistoryMark,
  args: { event: 'compacted', at: FIXTURE_TIME, cli: null },
  parameters: {
    docs: {
      description: {
        component:
          'A line that marks a moment, not a status: a static muted icon, the text and the time. A conversation with a CLI names the program, which keeps its own context.',
      },
    },
  },
});

export const Compacted = meta.story();
export const CompactionFailed = meta.story({
  args: { event: 'compaction_failed' },
});
export const Continued = meta.story({ args: { event: 'continued' } });
export const CompactedByCli = meta.story({ args: { cli: 'Codex' } });

export const Compacting = meta.story({
  render: () => (
    <MarkLine Icon={COMPACTING_ICON} text="Compacting the history" at={null} />
  ),
});
