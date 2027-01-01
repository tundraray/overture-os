import preview from '#.storybook/preview';
import { UserIcon, UsersIcon } from 'lucide-react';
import { useState, type ComponentProps } from 'react';

import {
  DataTable,
  type DataTableColumn,
  type DataTableRow,
} from '@ui/elements/data-table';
import { StateBadge } from '@ui/elements/state-badge';
import { ANNA, BORIS } from '../testing/people';

const COLUMNS: DataTableColumn[] = [
  { header: 'User' },
  { header: 'Status' },
  { header: 'Roles', shrinks: true },
  { header: 'Spent', align: 'end' },
];

const person = (name: string, email: string) => (
  <span className="flex min-w-0 flex-col">
    <span className="truncate">{name}</span>
    <span className="truncate text-caption text-muted-foreground">{email}</span>
  </span>
);

const enabled = <StateBadge state="ok">Enabled</StateBadge>;

const PEOPLE: DataTableRow[] = [
  {
    key: 'anna',
    name: ANNA.name,
    cells: [
      person(ANNA.name, 'anna@corp.example'),
      enabled,
      'SRE · On call',
      '$12.40',
    ],
  },
  {
    key: 'boris',
    name: BORIS.name,
    cells: [
      person(BORIS.name, 'boris@corp.example'),
      <StateBadge key="status" state="off">
        Disabled
      </StateBadge>,
      '—',
      '$0.00',
    ],
  },
];

const links = PEOPLE.map((row) => ({ ...row, href: '#', Icon: UserIcon }));

const ready = (rows: readonly DataTableRow[]) =>
  ({ status: 'ready', rows }) as const;

/** Rows that leave, to see where focus goes. */
function Leaving(props: ComponentProps<typeof DataTable>) {
  const [gone, setGone] = useState<string[]>([]);
  return (
    <DataTable
      {...props}
      state={ready(
        PEOPLE.filter((row) => !gone.includes(row.key)).map((row) => ({
          ...row,
          actions: [
            {
              label: 'Remove',
              onSelect: () => setGone([...gone, row.key]),
            },
          ],
        })),
      )}
    />
  );
}

const meta = preview.meta({
  title: 'Components/Tables and lists/Data table',
  component: DataTable,
  args: { caption: 'Users', columns: COLUMNS, state: ready(links) },
  parameters: {
    docs: {
      description: {
        component: `A list of records of one kind, compared by the same columns: users, roles, servers, models, rights. Rows keep the order of the server: a header does not sort.

**Variants**
- Link row: the record opens on its own page. The whole row is the link; an action at its end is its own Tab stop. The record open beside the list is marked.
- Row with actions: the action is done in place. Up to two buttons, or a "⋯" menu when the screen asks for it.
- Nested rows: parts of a record under it, always open.
- Expandable row: text the row has no room for. Several rows may be open; the choice lasts while the table is on screen.
- Two lines: for a table narrower than 720 px, where the screen asks for it. Plain and link rows only.
- Choosing rows and editing new rows: the screen builds them from the table parts (loading models into the catalogue). Rules below.

**States**
- Empty: an icon and two lines, no header. The action is the page's main button, not a copy inside the table.
- No matches: the header stays, one line in place of the rows.
- "Show more" under the last row; a failed next page puts the text and "Try again" there and keeps the loaded rows.
- A running action shows a spinner and blocks the actions of its row only.
- A result line is for an outcome worth seeing after the answer, such as a connection check.

**Text**
- A column header is one or two words, capitalised, without a full stop.
- A long cell is cut to one line with the full value in its tooltip; a technical name is monospaced.
- Numbers and money are right-aligned. A cell without a value shows "—".

**Accessibility**
- A table named by a hidden caption.
- A link row has the link in its first cell; the open one has \`aria-current="true"\`. Avatars are decorative.
- Actions are named "{action}: {record}".
- A nested row starts with hidden "in {parent}:".
- An expandable row's first cell is a button with \`aria-expanded\` and \`aria-controls\`; focus stays on it.
- A choosing row has a checkbox named by the record; the header's checkbox "Select all found" is mixed when some are chosen. A row that cannot be chosen says why.
- An edited cell is named "{column}: {record}", its chevron "All fields: {record}" with \`aria-expanded\`; a field's error is its description, and a row with an error in its hidden part opens by itself.
- Tab goes through links and buttons in the order on screen; Enter opens or presses.
- Loading and a failed load are announced as a status; a failed action or next page as an alert. A result line announces its start and outcome politely; a failure that was there before the page opened is only read with its row.
- A row that leaves is not announced. Focus goes to the next row, else the previous one, else the page title.`,
      },
    },
  },
});

export const LinkRows = meta.story();

export const Selected = meta.story({
  args: { state: ready([{ ...links[0]!, current: true }, links[1]!]) },
});

export const Actions = meta.story({
  render: (args) => <Leaving {...args} />,
});

export const ActionsMenu = meta.story({
  args: {
    actionsAs: 'menu',
    state: ready(
      PEOPLE.map((row) => ({
        ...row,
        actions: [
          { label: 'Disable', onSelect: () => undefined },
          { label: 'Reset password', onSelect: () => undefined },
        ],
      })),
    ),
  },
});

export const PendingAndFailedAction = meta.story({
  args: {
    state: ready([
      {
        ...PEOPLE[0]!,
        actions: [
          { label: 'Disable', onSelect: () => undefined, pending: true },
        ],
      },
      {
        ...PEOPLE[1]!,
        actions: [{ label: 'Enable', onSelect: () => undefined }],
        error: "Couldn't enable the account.",
      },
    ]),
  },
});

export const ResultLines = meta.story({
  args: {
    caption: 'Model providers',
    columns: [{ header: 'Provider' }, { header: 'Address' }],
    state: ready([
      {
        key: 'a',
        name: 'Anthropic',
        cells: ['Anthropic', 'api.anthropic.com'],
        result: {
          state: 'pending',
          text: 'Checking the connection…',
          announcement: 'Checking the connection of Anthropic',
        },
      },
      {
        key: 'b',
        name: 'Gateway',
        cells: ['Gateway', 'llm.corp.example'],
        result: {
          state: 'ok',
          badge: 'Works',
          text: '14:20',
          announcement: 'Gateway works',
        },
      },
      {
        key: 'c',
        name: 'Local',
        cells: ['Local', '10.0.0.4'],
        result: {
          state: 'failed',
          text: 'The provider did not answer within 30 seconds.',
          announcement: 'Local did not answer',
        },
      },
    ]),
  },
});

export const NestedRows = meta.story({
  args: {
    caption: 'Prices by model',
    columns: [{ header: 'Model' }, { header: 'Input', align: 'end' }],
    state: ready([
      {
        key: 'm',
        name: 'Claude Haiku 4.5',
        cells: ['Claude Haiku 4.5', '$1.00'],
        nested: [{ key: 'long', cells: ['Requests over 200k', '$2.00'] }],
      },
    ]),
  },
});

export const ExpandableRows = meta.story({
  args: {
    caption: 'Memory',
    columns: [{ header: 'Record' }, { header: 'Changed', align: 'end' }],
    state: ready([
      {
        key: 'r',
        name: 'Release day',
        cells: ['Release day', 'Nov 12'],
        text: 'The team releases on Tuesdays. A release on another day needs the on-call engineer to agree first.',
      },
    ]),
  },
});

export const TwoLines = meta.story({
  args: { twoLines: true },
  render: (args) => (
    <div className="w-90">
      <DataTable {...args} />
    </div>
  ),
});

export const Loading = meta.story({ args: { state: { status: 'loading' } } });

export const Empty = meta.story({
  args: {
    state: {
      status: 'ready',
      rows: [],
      empty: {
        Icon: UsersIcon,
        title: 'No users yet',
        description: 'Create an account to let someone sign in.',
      },
    },
  },
});

export const NoMatches = meta.story({
  args: {
    state: { status: 'ready', rows: [], noMatches: 'No users match "zed".' },
  },
});

export const Failed = meta.story({
  args: {
    state: {
      status: 'error',
      message: "Couldn't load the users.",
      onRetry: () => undefined,
    },
  },
});

export const MoreRows = meta.story({
  args: {
    state: {
      status: 'ready',
      rows: links,
      more: { onLoadMore: () => undefined, loading: false },
    },
  },
});

export const NextPageFailed = meta.story({
  args: {
    state: {
      status: 'ready',
      rows: links,
      more: {
        onLoadMore: () => undefined,
        loading: false,
        error: "Couldn't load more users.",
      },
    },
  },
});
