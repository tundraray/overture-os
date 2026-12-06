import { render, screen, waitFor, within } from '@/test/render';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SidebarProvider } from '@/components/ui/sidebar';
import { SIDEBAR_DEFAULT_WIDTH } from '@/lib/shell/sidebar-settings';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ShellServicesProvider } from '@/test/shell-services';
import type { ThreadListEntry } from '@/features/shell/history/group-threads';
import { ThreadHistoryItem, type RowPlace } from './thread-history-item';
import type { RowNotifications } from '../notifications/thread-notifications-menu';

type User = ReturnType<typeof userEvent.setup>;

const entry = (title: string | undefined): ThreadListEntry => ({
  id: 'a',
  remoteId: 'a',
  title,
  activityAt: 0,
  forkable: false,
  origin: null,
  state: null,
  answered: false,
  titleSetByHand: false,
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

const MENU_ITEMS = [
  'Rename',
  'Update title',
  'Pin',
  'Move to section',
  'Notifications',
  'Select',
  'Copy link',
  'Export to file',
  'Archive',
  'Delete',
];

describe('ThreadHistoryItem — «⋯» menu (SB-07)', () => {
  // feed-widgets AC-11.5 (UXRD FW-12): red when «Open beside» is not the first item, or stands on the row of the
  // conversation in the main area.
  it.each([
    {
      row: 'another conversation',
      isActive: false,
      items: ['Open beside', ...MENU_ITEMS],
    },
    {
      row: 'the conversation in the main area',
      isActive: true,
      items: MENU_ITEMS,
    },
  ])(
    'the «⋯» button names the thread, announces a menu and offers its items on $row',
    async ({ isActive, items }) => {
      const user = userEvent.setup();
      renderItem('Release plan', { isActive });

      const trigger = screen.getByRole('button', {
        name: 'Actions for chat “Release plan”',
      });
      expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
      await user.click(trigger);

      const menu = await screen.findByRole('menu');
      expect(
        within(menu)
          .getAllByRole('menuitem')
          .map((item) => item.textContent),
      ).toEqual(items);
    },
  );
});

describe('ThreadHistoryItem — rename field (SB-08, AC-05.1–05.3, FR-15)', () => {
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

  it('focuses the field before the menu popup finishes a long exit animation', async () => {
    // jsdom has no Web Animations; base-ui waits for what getAnimations reports before finishing a close.
    // The exit animation is long against the wait below, so focusing only after it ends fails the wait,
    // and the animation clock is the only reference: no tight wall-clock bound that load could trip.
    let animationFinished = false;
    const slowExit = {
      effect: { getTiming: () => ({ duration: 4000, iterations: 1 }) },
      finished: new Promise<void>((resolve) =>
        setTimeout(() => {
          animationFinished = true;
          resolve();
        }, 4000),
      ),
      pending: false,
      playState: 'running',
    };
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
      configurable: true,
      value: () => [slowExit],
    });
    const user = userEvent.setup();
    renderItem('Release plan');

    await user.click(
      screen.getByRole('button', { name: 'Actions for chat “Release plan”' }),
    );
    await user.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', {
        name: 'Rename',
      }),
    );

    const field = await screen.findByRole(
      'textbox',
      { name: 'Chat title' },
      { timeout: 2500 },
    );
    await waitFor(() => expect(field).toHaveFocus(), { timeout: 2500 });
    expect(animationFinished).toBe(false);
  });

  // The menu that closes with «Rename» has no «⋯» to return focus to; the menu library then hands focus to
  // the trigger of a menu used before, the field loses it and closes at once (fixed 2026-11-28).
  it('stays open with focus when another row’s menu was used before', async () => {
    const user = userEvent.setup();
    const row = (id: string, title: string) => (
      <ThreadHistoryItem
        entry={{ ...entry(title), id, remoteId: id }}
        state={null}
        isActive={false}
        titlePending={false}
        onRename={vi.fn()}
        onRequestDelete={vi.fn()}
        onFork={vi.fn()}
        onOpenBeside={vi.fn()}
        onArchive={vi.fn()}
        notifications={NOTIFICATIONS}
        place={PLACE}
        {...ROW_EXTRAS}
      />
    );
    render(
      <>
        {row('a', 'Release plan')}
        {row('b', 'Report')}
      </>,
      { wrapper: Wrapper },
    );
    await user.click(
      screen.getByRole('button', { name: 'Actions for chat “Report”' }),
    );
    await screen.findByRole('menu');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    const field = await startRename(user, 'Release plan');
    // The menu's close and its focus return run after the click.
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(field).toBeInTheDocument();
    expect(field).toHaveFocus();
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

  it('Enter on the unchanged title closes the field without onRename', async () => {
    const user = userEvent.setup();
    const { onRename } = renderItem('Release plan');

    const field = await startRename(user, 'Release plan');
    await user.type(field, '{End}  {Enter}');

    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox', { name: 'Chat title' })).toBeNull();
  });

  it('leaving the field saves a valid changed title', async () => {
    const user = userEvent.setup();
    const { onRename } = renderItem('Release plan');

    const field = await startRename(user, 'Release plan');
    await user.clear(field);
    await user.type(field, 'Q3 report');
    await user.click(document.body);

    expect(onRename).toHaveBeenCalledExactlyOnceWith('Q3 report');
    expect(screen.queryByRole('textbox', { name: 'Chat title' })).toBeNull();
  });

  it('accepts at most 200 characters and blocks global shortcuts inside the field', async () => {
    const user = userEvent.setup();
    renderItem('Release plan');

    const field = await startRename(user, 'Release plan');
    expect(field).toHaveAttribute('maxLength', '200');
    expect(field.closest('[data-shortcuts-blocked]')).not.toBeNull();
    await user.clear(field);
    await user.type(field, 'x'.repeat(201));

    expect(field).toHaveValue('x'.repeat(200));
  });
});

describe('ThreadHistoryItem — title (AC-01.6, D-06)', () => {
  it('a thread without a title reads «New chat» and opens the field with it', async () => {
    const user = userEvent.setup();
    renderItem(undefined);

    expect(screen.getByRole('link', { name: 'New chat' })).toHaveAttribute(
      'href',
      '/chat/a',
    );
    const field = await startRename(user, 'New chat');

    expect(field).toHaveValue('New chat');
  });

  it('a truncated title shows the full title in a tooltip on hover', async () => {
    const LONG_TITLE =
      'A very long conversation title that does not fit into the sidebar row';
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200);
    const user = userEvent.setup();
    renderItem(LONG_TITLE);

    await user.hover(screen.getByRole('link', { name: LONG_TITLE }));

    const tooltip = await screen.findByText(
      LONG_TITLE,
      { selector: '[data-slot="tooltip-content"]' },
      { timeout: 2000 },
    );
    expect(tooltip).toBeVisible();
  });

  it('a title that fits shows no tooltip on hover', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(120);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200);
    const user = userEvent.setup();
    renderItem('Report');

    await user.hover(screen.getByRole('link', { name: 'Report' }));
    await new Promise((resolve) => setTimeout(resolve, 700));

    expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull();
  });
});

describe('ThreadHistoryItem — Checked row (SB-06, read-marks KD-6)', () => {
  it('a row in the selection ends its link name with «, selected»', () => {
    renderItem('Release plan', { selected: true });

    expect(
      screen.getByRole('link', { name: 'Release plan, selected' }),
    ).toBeInTheDocument();
  });
});
