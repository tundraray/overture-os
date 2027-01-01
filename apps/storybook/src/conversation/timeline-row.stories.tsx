import preview from '#.storybook/preview';
import { SearchIcon } from 'lucide-react';

import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from '@ui/elements/collapsible-root';
import {
  DETAIL_BLOCK_CLASS,
  TIMELINE_ROW_CLASS,
  TimelineChevron,
} from '@ui/elements/timeline-row';

const meta = preview.meta({
  title: 'Blocks/Chat notices/Timeline row',
  parameters: {
    docs: {
      description: {
        component:
          'The borderless row of the feed: a tool call, a group of calls, reasoning, the steps of a run. It has no fill; its chevron shows on hover, on focus and while open, and always under a finger. Enter and Space open it.',
      },
    },
  },
});

type RowProps = { open?: boolean; text?: string };

function Row({
  open = false,
  text = 'Search the logs · 42 records',
}: RowProps) {
  return (
    <CollapsibleRoot defaultOpen={open} className="max-w-md">
      <CollapsibleTrigger className={TIMELINE_ROW_CLASS}>
        <SearchIcon aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">{text}</span>
        <TimelineChevron />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className={DETAIL_BLOCK_CLASS}>
          query: timeout, service: checkout, last 24 hours
        </div>
      </CollapsibleContent>
    </CollapsibleRoot>
  );
}

export const Closed = meta.story({ render: () => <Row /> });
export const Open = meta.story({ render: () => <Row open /> });

export const Focused = meta.story({
  render: () => <Row />,
  play: async ({ userEvent }) => {
    await userEvent.tab();
  },
});

export const LongText = meta.story({
  render: () => (
    <Row text="Search the logs of the checkout service for every request that took longer than thirty seconds last night" />
  ),
});
