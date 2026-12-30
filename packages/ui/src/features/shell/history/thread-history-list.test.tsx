import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ThreadGroup, ThreadListEntry } from '@overture-os/client';

import { HistorySelectionProvider } from '../../../history-selection';
import { SIDEBAR_DEFAULT_WIDTH } from '../../../shell';
import { SidebarProvider } from '../../../sidebar';
import {
  render,
  screen,
  ShellServicesProvider,
  waitFor,
  within,
} from '../../../test-support';
import { Toaster } from '../../../toaster';
import { TooltipProvider } from '../../../tooltip';
import type { RowNotifications } from '../notifications/thread-notifications-menu';

import { SendToSelectedDialog } from './send-to-selected-dialog';
import { ThreadHistoryItem } from './thread-history-item';
import {
  ThreadHistoryListView,
  type ThreadHistoryListViewProps,
} from './thread-history-list';

const entry = (
  id: string,
  title: string | undefined,
  overrides: Partial<ThreadListEntry> = {},
): ThreadListEntry => ({
  id,
  remoteId: id,
  title,
  activityAt: 0,
  forkable: true,
  origin: null,
  executor: null,
  state: null,
  answered: false,
  titleSetByHand: false,
  projectId: null,
  notificationLevel: null,
  ...overrides,
});

const NO_MARKS = { read: false, unread: false };

const NOTIFICATIONS: RowNotifications = {
  defaultLevel: 'all',
  permission: 'granted',
  onChoose: vi.fn(),
  onEnable: vi.fn(),
};

const GROUPS: readonly ThreadGroup[] = [
  {
    kind: 'date',
    key: 'today',
    entries: [entry('a', 'Release plan'), entry('b', 'Report')],
  },
  { kind: 'date', key: 'yesterday', entries: [entry('c', 'Notes')] },
  { kind: 'date', key: 'older', entries: [entry('d', 'Archive')] },
];

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <ShellServicesProvider>
      <TooltipProvider>
        <SidebarProvider defaultOpen defaultWidth={SIDEBAR_DEFAULT_WIDTH}>
          <HistorySelectionProvider
            focusFallback={() => null}
            renderMessage={(props) => <SendToSelectedDialog {...props} />}
          >
            <nav aria-label="Chat history">{children}</nav>
          </HistorySelectionProvider>
        </SidebarProvider>
      </TooltipProvider>
    </ShellServicesProvider>
  );
}

/** No place change is exercised here: the store's actions are inert. */
const PLACES: ThreadHistoryListViewProps['places'] = {
  place: vi.fn(),
  createSectionWith: vi.fn(),
  renameSection: vi.fn(),
  moveSection: vi.fn(),
  deleteSection: vi.fn(),
};

const renderItem: ThreadHistoryListViewProps['renderItem'] = (item, row) => (
  <ThreadHistoryItem
    key={item.id}
    entry={item}
    state={null}
    isActive={false}
    titlePending={false}
    onRename={vi.fn()}
    onRequestDelete={row.onRequestDelete}
    onFork={vi.fn()}
    onOpenBeside={vi.fn()}
    onArchive={row.onArchive}
    notifications={NOTIFICATIONS}
    place={row.place}
    marks={NO_MARKS}
    onMark={vi.fn()}
    onUpdateTitle={vi.fn()}
    selection={row.selection}
  />
);

/** Inert defaults for tests that exercise individual rows or only one batch action. */
const SELECTION_ACTIONS: ThreadHistoryListViewProps['selectionActions'] = {
  marksOf: () => NO_MARKS,
  archive: vi.fn(),
  restore: vi.fn(),
  delete: vi.fn(),
  mark: vi.fn(),
};

/** No archive is exercised here: the actions are inert. */
const ARCHIVING: ThreadHistoryListViewProps['archiving'] = {
  archive: vi.fn(),
  restore: vi.fn(),
};

/** All pages loaded: SB-10 is not rendered. */
const NO_MORE_PAGES: ThreadHistoryListViewProps['pagination'] = {
  hasMore: false,
  isLoadingMore: false,
  loadMoreFailed: false,
  onLoadMore: () => {},
};

function renderView(
  props: Pick<ThreadHistoryListViewProps, 'state'> &
    Partial<Pick<ThreadHistoryListViewProps, 'pagination'>> & {
      activeThreadId?: string;
    },
): void {
  const renderActiveItem: ThreadHistoryListViewProps['renderItem'] = (
    item,
    row,
  ) => (
    <ThreadHistoryItem
      key={item.id}
      entry={item}
      state={null}
      isActive={item.id === props.activeThreadId}
      titlePending={false}
      onRename={vi.fn()}
      onRequestDelete={row.onRequestDelete}
      onFork={vi.fn()}
      onOpenBeside={vi.fn()}
      onArchive={row.onArchive}
      notifications={NOTIFICATIONS}
      place={row.place}
      marks={NO_MARKS}
      onMark={vi.fn()}
      onUpdateTitle={vi.fn()}
      selection={row.selection}
    />
  );
  render(
    <ThreadHistoryListView
      state={props.state}
      pagination={props.pagination ?? NO_MORE_PAGES}
      renderItem={renderActiveItem}
      places={PLACES}
      archiving={ARCHIVING}
      selectionActions={SELECTION_ACTIONS}
      openThreadId={props.activeThreadId}
      onDelete={vi.fn()}
    />,
    { wrapper: Wrapper },
  );
}

/** The list with an optimistic delete: a confirmed thread leaves the groups, as the runtime's list does. */
function DeletableList({
  onDelete,
}: {
  onDelete: (entry: ThreadListEntry) => void;
}) {
  const [groups, setGroups] = useState(GROUPS);
  return (
    <ThreadHistoryListView
      state={{ kind: 'ready', groups }}
      pagination={NO_MORE_PAGES}
      renderItem={renderItem}
      places={PLACES}
      archiving={ARCHIVING}
      selectionActions={SELECTION_ACTIONS}
      openThreadId={undefined}
      onDelete={(deleted) => {
        onDelete(deleted);
        setGroups((current) =>
          current
            .map((group) => ({
              ...group,
              entries: group.entries.filter((item) => item.id !== deleted.id),
            }))
            .filter((group) => group.entries.length > 0),
        );
      }}
    />
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ThreadHistoryListView — SB-10 next page (AC-19.1)', () => {
  it(`Error: «Couldn't load more chats» in role="alert", «Retry» calls onLoadMore, loaded threads stay`, async () => {
    const user = userEvent.setup();
    const onLoadMore =
      vi.fn<ThreadHistoryListViewProps['pagination']['onLoadMore']>();
    renderView({
      state: { kind: 'ready', groups: GROUPS },
      pagination: {
        hasMore: true,
        isLoadingMore: false,
        loadMoreFailed: true,
        onLoadMore,
      },
    });
    const loadedTitles = ['Release plan', 'Report', 'Notes', 'Archive'];
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(
      loadedTitles,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("Couldn't load more chats");
    expect(
      screen.queryByRole('button', { name: 'Show more chats' }),
    ).toBeNull();
    const retry = screen.getByRole('button', { name: 'Retry' });
    expect(alert).not.toContainElement(retry);

    await user.click(retry);

    expect(onLoadMore).toHaveBeenCalledExactlyOnceWith('pointer');
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(
      loadedTitles,
    );
  });
});

describe('ThreadHistoryListView — keyboard (AC-22.2)', () => {
  it('↑/↓ move focus between thread links across group boundaries; Home/End jump to the first/last link', async () => {
    const user = userEvent.setup();
    renderView({ state: { kind: 'ready', groups: GROUPS } });
    const link = (name: string) => screen.getByRole('link', { name });

    link('Report').focus();
    await user.keyboard('{ArrowDown}');
    expect(link('Notes')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(link('Archive')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(link('Archive')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(link('Notes')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(link('Report')).toHaveFocus();
    await user.keyboard('{End}');
    expect(link('Archive')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(link('Release plan')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(link('Release plan')).toHaveFocus();
  });
});

describe('ThreadHistoryListView — deleting a thread that is not open (AC-06.3)', () => {
  it.each([
    {
      name: 'moves focus to the next link, across group boundaries',
      id: 'b',
      title: 'Report',
      focused: 'Notes',
    },
    {
      name: 'from the last link falls back to the previous one',
      id: 'd',
      title: 'Archive',
      focused: 'Notes',
    },
  ])(
    '«⋯» → «Delete» → «Delete» deletes the thread and $name',
    async ({ id, title, focused }) => {
      const user = userEvent.setup();
      const onDelete = vi.fn<(entry: ThreadListEntry) => void>();
      render(<DeletableList onDelete={onDelete} />, { wrapper: Wrapper });

      await user.click(
        screen.getByRole('button', { name: `Actions for chat “${title}”` }),
      );
      await user.click(
        within(await screen.findByRole('menu')).getByRole('menuitem', {
          name: 'Delete',
        }),
      );
      const dialog = await screen.findByRole('alertdialog', {
        name: 'Delete chat?',
      });
      await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

      expect(onDelete).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id, title }),
      );
      expect(screen.queryByRole('link', { name: title })).toBeNull();
      await waitFor(() =>
        expect(screen.getByRole('link', { name: focused })).toHaveFocus(),
      );
    },
  );
});

it('selects across groups and restores only the conversations that were archived', async () => {
  const user = userEvent.setup();
  const first = entry('a', 'Release plan');
  const refused = entry('b', 'Report');
  const last = entry('c', 'Notes');
  const restore = vi.fn(async (entries: readonly ThreadListEntry[]) => [
    ...entries,
  ]);
  const archive = vi.fn(async (entries: readonly ThreadListEntry[]) =>
    entries.filter((item) => item.id !== refused.id),
  );

  function view(groups: readonly ThreadGroup[]) {
    return (
      <>
        <ThreadHistoryListView
          state={{ kind: 'ready', groups }}
          pagination={NO_MORE_PAGES}
          renderItem={renderItem}
          places={PLACES}
          archiving={ARCHIVING}
          selectionActions={{ ...SELECTION_ACTIONS, archive, restore }}
          openThreadId={undefined}
          onDelete={vi.fn()}
        />
        <Toaster />
      </>
    );
  }
  const { rerender } = render(
    view([
      { kind: 'pinned', entries: [first, refused] },
      { kind: 'date', key: 'today', entries: [last] },
    ]),
    { wrapper: Wrapper },
  );
  await user.keyboard('{Control>}');
  await user.click(screen.getByRole('link', { name: 'Release plan' }));
  await user.keyboard('{/Control}{Shift>}');
  await user.click(screen.getByRole('link', { name: 'Notes' }));
  await user.keyboard('{/Shift}');
  expect(screen.getByText('Selected: 3')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Archive' }));
  expect(archive).toHaveBeenCalledExactlyOnceWith([first, refused, last]);
  expect(
    await screen.findByText('2 conversations archived'),
  ).toBeInTheDocument();
  expect(
    screen.getByText("Couldn't change 1 conversation"),
  ).toBeInTheDocument();
  rerender(view([{ kind: 'pinned', entries: [refused] }]));
  await waitFor(() =>
    expect(screen.getByRole('link', { name: 'Report' })).toHaveFocus(),
  );

  await user.click(screen.getByRole('button', { name: 'Restore' }));
  expect(restore).toHaveBeenCalledExactlyOnceWith([first, last]);
});

it('keeps the message, recipients and selection when the sidebar changes layout', async () => {
  const user = userEvent.setup();
  const view = (layout: string) => (
    <ThreadHistoryListView
      key={layout}
      state={{ kind: 'ready', groups: GROUPS }}
      pagination={NO_MORE_PAGES}
      renderItem={renderItem}
      places={PLACES}
      archiving={ARCHIVING}
      selectionActions={SELECTION_ACTIONS}
      openThreadId={undefined}
      onDelete={vi.fn()}
    />
  );
  const { rerender } = render(view('drawer'), { wrapper: Wrapper });
  await user.keyboard('{Control>}');
  await user.click(screen.getByRole('link', { name: 'Release plan' }));
  await user.click(screen.getByRole('link', { name: 'Notes' }));
  await user.keyboard('{/Control}');
  await user.click(screen.getByRole('button', { name: 'Send message' }));
  const field = screen.getByRole('textbox', { name: 'Message' });
  await user.type(field, 'Review the notes');
  const dialog = screen.getByRole('dialog');
  rerender(view('column'));
  expect(screen.getByRole('dialog')).toBe(dialog);
  expect(field).toHaveValue('Review the notes');
  expect(within(dialog).getByText('Release plan')).toBeInTheDocument();
  expect(within(dialog).getByText('Notes')).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(await screen.findByText('Selected: 2')).toBeInTheDocument();
});
