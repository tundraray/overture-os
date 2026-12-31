import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ThreadListEntry } from '@overture-os/client';

import type { RowPlace } from '../../../elements/move-to-section-menu';
import { SidebarProvider } from '../../../elements/sidebar';
import { TooltipProvider } from '../../../elements/tooltip';
import { SIDEBAR_DEFAULT_WIDTH } from '../../../lib/sidebar-width';
import {
  render,
  screen,
  ShellServicesProvider,
  waitFor,
  within,
} from '../../../test-support';
import type { RowNotifications } from '../notifications/thread-notifications-menu';

import { ThreadHistoryItem } from './thread-history-item';

type User = ReturnType<typeof userEvent.setup>;

const entry = (title: string | undefined): ThreadListEntry => ({
  id: 'a',
  remoteId: 'a',
  title,
  activityAt: 0,
  forkable: false,
  origin: null,
  executor: null,
  state: null,
  answered: false,
  titleSetByHand: false,
  projectId: null,
  notificationLevel: null,
});

/** The read-marks props of a row no test here exercises. */
const ROW_EXTRAS = {
  marks: { read: false, unread: false },
  onMark: vi.fn(),
  onUpdateTitle: vi.fn(),
  selection: { selected: false, onSelect: vi.fn() },
};

const NOTIFICATIONS: RowNotifications = {
  defaultLevel: 'all',
  permission: 'granted',
  onChoose: vi.fn(),
  onEnable: vi.fn(),
};

const PLACE: RowPlace = {
  pinned: false,
  sectionId: null,
  sections: [],
  onPlace: vi.fn(),
  onNewSection: vi.fn(),
};

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <ShellServicesProvider>
      <TooltipProvider>
        <SidebarProvider defaultOpen defaultWidth={SIDEBAR_DEFAULT_WIDTH}>
          <ul>{children}</ul>
        </SidebarProvider>
      </TooltipProvider>
    </ShellServicesProvider>
  );
}

function renderItem(
  title: string | undefined,
  { selected = false, isActive = false } = {},
) {
  const onRename = vi.fn<(title: string) => void>();

  render(
    <ThreadHistoryItem
      entry={entry(title)}
      state={null}
      isActive={isActive}
      titlePending={false}
      onRename={onRename}
      onRequestDelete={vi.fn()}
      onFork={vi.fn()}
      onOpenBeside={vi.fn()}
      onArchive={vi.fn()}
      notifications={NOTIFICATIONS}
      place={PLACE}
      {...ROW_EXTRAS}
      selection={{ selected, onSelect: vi.fn() }}
    />,
    { wrapper: Wrapper },
  );

  return { onRename };
}

/** «⋯» → «Rename»; resolves with the focused title field. */
async function startRename(
  user: User,
  title: string,
): Promise<HTMLInputElement> {
  const trigger = screen.getByRole('button', {
    name: `Actions for chat “${title}”`,
  });

  await user.click(trigger);
  const menu = await screen.findByRole('menu');
  await user.click(within(menu).getByRole('menuitem', { name: 'Rename' }));

  const field = await screen.findByRole<HTMLInputElement>('textbox', {
    name: 'Chat title',
  });

  await waitFor(() => expect(field).toHaveFocus());
  return field;
}

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations');
});

describe('ThreadHistoryItem — rename field', () => {
  it('Enter saves the trimmed title once, closes the field and returns focus to the thread link', async () => {
    const user = userEvent.setup();
    const { onRename } = renderItem('Release plan');

    const field = await startRename(user, 'Release plan');
    expect(field).toHaveValue('Release plan');
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe('Release plan'.length);
    await user.clear(field);
    await user.type(field, '  Q3 report  {Enter}');

    expect(onRename).toHaveBeenCalledExactlyOnceWith('Q3 report');
    expect(screen.queryByRole('textbox', { name: 'Chat title' })).toBeNull();

    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Release plan' })).toHaveFocus(),
    );
  });

  it('Esc cancels without saving and returns focus to the thread link', async () => {
    const user = userEvent.setup();
    const { onRename } = renderItem('Release plan');

    const field = await startRename(user, 'Release plan');
    await user.clear(field);
    await user.type(field, 'Something else{Escape}');

    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox', { name: 'Chat title' })).toBeNull();

    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Release plan' })).toHaveFocus(),
    );
  });

  it('empty + Enter keeps the field open with aria-invalid and «Enter a title», without onRename', async () => {
    const user = userEvent.setup();
    const { onRename } = renderItem('Release plan');

    const field = await startRename(user, 'Release plan');
    await user.clear(field);
    await user.type(field, '   {Enter}');

    expect(onRename).not.toHaveBeenCalled();
    expect(field).toBeInTheDocument();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription('Enter a title');
    expect(screen.getByText('Enter a title')).toBeVisible();

    await user.type(field, 'x');

    expect(field).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByText('Enter a title')).toBeNull();
  });
});
