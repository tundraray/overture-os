import preview from '#.storybook/preview';
import { FileTextIcon } from 'lucide-react';
import { fn } from 'storybook/test';

import {
  OverviewList,
  OverviewWidget,
  ROW_BUTTON,
  RowLine,
} from '@ui/elements/overview-widget';

const ITEMS = [
  'Incident report',
  'Follow-up actions',
  'Timeline of the night',
  'Notes of the review with the payments team and everyone who was on call',
];

const rows = (items: readonly string[]) => (
  <OverviewList items={items} keyOf={(item) => item}>
    {(item) => (
      <button type="button" className={ROW_BUTTON}>
        <RowLine text={item} aside="12:40" />
      </button>
    )}
  </OverviewList>
);

const meta = preview.meta({
  title: 'Blocks/Side panel/Overview widget',
  component: OverviewWidget<string>,
  args: {
    Icon: FileTextIcon,
    heading: 'Documents',
    widget: { status: 'ready', items: ITEMS },
    count: (items) => String(items.length),
    onOpen: fn(),
    children: rows,
  },
  decorators: [
    (Story) => (
      <div className="w-80">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `One kind of a conversation's data in "Overview": the count and at most three items. What can be done with an item is done in its full view; only allowed tools are revoked right in the row.

- A kind with no items has no widget.
- The widget is a section with an \`h2\` heading and a list. A heading that opens a tab is a button named "{heading}, {count}" and described "Open the “{heading}” tab"; "All" stands only on plan, documents and files.
- A row's name joins its texts with commas. Tab walks the heading buttons, the rows and the buttons in them.
- Changes of rows and counts are not announced; a failure is an \`alert\`.
- After a press that opens a tab, focus goes to that tab; a waiting row takes it to the card's head, a branch row to the conversation.
- When a focused row leaves, also from another window, focus goes to the nearest row below, else above, else to the "Overview" tab.
- "Revoke" is named "Revoke permission: {tool}, {server}". The user's own revocation is announced once, a failed one is an \`alert\`.
- "{n} more" says whether it is expanded. Titles are not translated and are cut at the end, file names in the middle; the whole text is in the tooltip.`,
      },
    },
  },
});

export const Filled = meta.story();

export const WithoutFullView = meta.story({ args: { onOpen: null } });

export const Loading = meta.story({ args: { widget: { status: 'loading' } } });

export const LoadError = meta.story({
  args: { widget: { status: 'error', retry: fn() } },
});
