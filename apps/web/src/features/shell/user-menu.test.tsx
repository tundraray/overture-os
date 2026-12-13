import { render, screen, waitFor, within } from '@/test/render';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpConnection } from '@overture-os/contracts';
import { ThemeProvider } from '@/components/theme-provider';
import { SidebarProvider } from '@/components/ui/sidebar';
import { SIDEBAR_DEFAULT_WIDTH } from '@/lib/shell/sidebar-settings';
import { TooltipProvider } from '@/components/ui/tooltip';
import { createShellServices } from '@/features/shell/create-shell-services';
import { currentUser } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { setTestMedia } from '@/test/setup';
import {
  ShellActionsContext,
  type ShellActions,
} from '@/lib/shell/shell-actions';
import {
  ShellServicesContext,
  type ShellServices,
} from '@/lib/shell/shell-services';
import { UserMenu } from './user-menu';

/** The menu calls only "Keyboard shortcuts" of the shell actions. */
const actions: ShellActions = {
  newChat: vi.fn(),
  leaveTo: vi.fn(),
  retryHistory: vi.fn(),
  retrySwitch: vi.fn(),
  openPalette: vi.fn(),
  openShortcuts: vi.fn(),
  openTour: vi.fn(),
  closeShellDialog: vi.fn(),
  openAdjacentThread: vi.fn(),
  selectAdjacentTab: vi.fn(),
  reopenClosedTab: vi.fn(),
  importFromFile: vi.fn(),
  findInConversation: vi.fn(),
  newChatWith: vi.fn(),
};

function Harness({ services }: { services: ShellServices }) {
  return (
    <ShellServicesContext.Provider value={services}>
      <ShellActionsContext.Provider value={actions}>
        <UserMenu triggerClassName="" />
      </ShellActionsContext.Provider>
    </ShellServicesContext.Provider>
  );
}

/** The `RootLayout` theme configuration (DD «Theme, font, tokens»); `assign` stands in for the page navigation. */
function renderUserMenu(assign: (url: string) => void = vi.fn()) {
  const services = createShellServices({ location: { assign } });
  render(
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      enableColorScheme
      disableTransitionOnChange
    >
      <TooltipProvider>
        <SidebarProvider defaultOpen defaultWidth={SIDEBAR_DEFAULT_WIDTH}>
          <Harness services={services} />
        </SidebarProvider>
      </TooltipProvider>
    </ThemeProvider>,
  );
  return { services };
}

const MENU_BUTTON = 'User menu Anna Smith';

const SENTRY: McpConnection = {
  server: 'sentry',
  url: 'https://mcp.sentry.dev/mcp',
  mode: 'oauth',
  status: 'needs_auth',
};
const JIRA: McpConnection = {
  server: 'jira',
  url: 'https://jira.example.com/mcp',
  mode: 'oauth',
  status: 'connected',
};

const isDark = (): boolean =>
  document.documentElement.classList.contains('dark');

async function chooseMode(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
): Promise<void> {
  await user.click(await screen.findByRole('button', { name: MENU_BUTTON }));
  const menu = await screen.findByRole('menu');
  await user.click(within(menu).getByRole('menuitemradio', { name: label }));
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
}

afterEach(() => {
  localStorage.clear();
  document.documentElement.className = '';
  document.documentElement.style.colorScheme = '';
});

describe('UserMenu — mode (TM-01, AC-09.1, AC-12.1; theming MC-1)', () => {
  it('«Dark» puts `dark` on <html>; «System» follows prefers-color-scheme', async () => {
    setTestMedia({ colorScheme: 'dark' });
    const user = userEvent.setup();
    renderUserMenu();

    await chooseMode(user, 'Light');
    await waitFor(() => expect(isDark()).toBe(false));

    await chooseMode(user, 'Dark');
    await waitFor(() => expect(isDark()).toBe(true));
    expect(screen.getByRole('button', { name: MENU_BUTTON })).toHaveFocus();

    await chooseMode(user, 'Light');
    await waitFor(() => expect(isDark()).toBe(false));

    // The OS prefers dark: «System» must switch <html> back to dark, then track the OS setting.
    await chooseMode(user, 'System');
    await waitFor(() => expect(isDark()).toBe(true));

    setTestMedia({ colorScheme: 'light' });
    await waitFor(() => expect(isDark()).toBe(false));
  });
});

describe('UserMenu — the signed-in user (UM-01, AC-01.2, MC-6)', () => {
  it("menu shows the user's name and email, «My access» and «Sign out», no dev-mode caption; «Sign out» signs out and opens the login page", async () => {
    const steps: string[] = [];
    server.use(
      http.post('/api/auth/sign-out', () => {
        steps.push('sign-out');
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderUserMenu((url) => steps.push(`assign ${url}`));

    const trigger = await screen.findByRole('button', { name: MENU_BUTTON });
    expect(within(trigger).getByText('AS')).toBeInTheDocument();

    await user.click(trigger);
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Anna Smith')).toBeInTheDocument();
    expect(within(menu).getByText('anya@corp.example')).toBeInTheDocument();
    expect(
      within(menu).getByRole('menuitem', { name: 'My access' }),
    ).toHaveAttribute('href', '/account');
    // Theming TP-02, KD-5: the line names the current theme and leads to its section, not just the page.
    expect(
      within(menu).getByRole('menuitem', { name: 'Theme: Graphite' }),
    ).toHaveAttribute('href', '/account#theme');
    expect(within(menu).queryByText(/development/)).toBeNull();

    await user.click(within(menu).getByRole('menuitem', { name: 'Sign out' }));
    await waitFor(() =>
      expect(steps).toEqual(['sign-out', 'assign /login?reason=signed_out']),
    );
  });

  // AC-14.1, UM-01, MC-6: only `needs_auth` rows count; the count goes to the trigger's name and next to «My access».
  it.each([
    {
      name: 'nothing waits → no count',
      list: [JIRA],
      label: MENU_BUTTON,
      count: null,
    },
    {
      name: 'one needs_auth → dot and «1»',
      list: [SENTRY, JIRA],
      label: `${MENU_BUTTON}, sign-in needed: 1`,
      count: '1',
    },
  ] as const)('$name', async ({ list, label, count }) => {
    let served = false;
    server.use(
      http.get('/api/mcp/connections', () => {
        served = true;
        return HttpResponse.json([...list]);
      }),
    );
    const user = userEvent.setup();
    renderUserMenu();

    // The «nothing» row must look after the read, not before it.
    await waitFor(() => expect(served).toBe(true));
    const trigger = await screen.findByRole('button', { name: label });
    await user.click(trigger);
    const access = within(await screen.findByRole('menu')).getByRole(
      'menuitem',
      { name: 'My access' },
    );
    if (count === null) expect(access).toHaveTextContent(/^My access$/);
    else expect(access).toHaveTextContent(`My access${count}`);
  });

  // The menu lives in the shell, «Disconnect» on the page: the count must come back without a page reload.
  it('a disconnect brings the count back without a reload', async () => {
    let list: McpConnection[] = [JIRA];
    server.use(
      http.get('/api/mcp/connections', () => HttpResponse.json(list)),
      http.delete('/api/mcp/connections/jira', () => {
        list = [{ ...JIRA, status: 'needs_auth' }];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { services } = renderUserMenu();
    await screen.findByRole('button', { name: MENU_BUTTON });

    await services.mcpConnections.disconnect('jira');

    expect(
      await screen.findByRole('button', {
        name: `${MENU_BUTTON}, sign-in needed: 1`,
      }),
    ).toBeInTheDocument();
  });

  it('without a name the block shows the email up to «@»', async () => {
    server.use(
      http.get('/api/auth/me', () =>
        HttpResponse.json(currentUser({ name: '' })),
      ),
    );
    renderUserMenu();

    expect(
      await screen.findByRole('button', { name: 'User menu anya' }),
    ).toBeInTheDocument();
  });
});
