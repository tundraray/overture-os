import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { McpConnection } from '@overture-os/contracts';
import { currentUser } from '@overture-os/contracts/testing';
import {
  ShellActionsContext,
  ShellServicesContext,
  SIDEBAR_DEFAULT_WIDTH,
  TooltipProvider,
  UserMenu,
  type ShellActions,
  type ShellServices,
} from '@overture-os/ui';

import { ThemeProvider } from '@/components/theme-provider';
import { SidebarProvider } from '@/components/ui/sidebar';
import { createWebShellServices } from '@/features/shell/create-web-shell-services';
import { createTestLiveSource } from '@/test/live-source';
import { server } from '@/test/msw-server';
import { render, screen, waitFor, within } from '@/test/render';

import { WebAppPlatform } from './web-app-platform';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn() }),
}));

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
        <WebAppPlatform services={services}>
          <UserMenu triggerClassName="" />
        </WebAppPlatform>
      </ShellActionsContext.Provider>
    </ShellServicesContext.Provider>
  );
}

/** The `RootLayout` theme configuration (DD «Theme, font, tokens»); `assign` stands in for the page navigation. */
function renderUserMenu(assign: (url: string) => void = vi.fn()) {
  const liveSource = createTestLiveSource();
  const services = createWebShellServices({
    location: { assign },
    openEventSource: liveSource.open,
  });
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
  // The shell opens the live stream; the connections are read once it is open.
  void services.live.watch(null);
  liveSource.emit('ready', {});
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
  expiresAt: null,
  schedules: [],
};
const LINEAR: McpConnection = {
  server: 'linear',
  url: 'https://mcp.linear.app/mcp',
  mode: 'oauth',
  status: 'ended',
  endedAt: '2026-12-22T14:32:00.000Z',
  schedules: [],
};

afterEach(() => {
  localStorage.clear();
  document.documentElement.className = '';
  document.documentElement.style.colorScheme = '';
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

  // Rows to connect, for the first time or again, count and a connected one does not; the count goes to the trigger's
  // name and next to «My access».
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
      label: `${MENU_BUTTON}, to connect: 1`,
      count: '1',
    },
    {
      name: 'an ended connection counts too → «2»',
      list: [SENTRY, JIRA, LINEAR],
      label: `${MENU_BUTTON}, to connect: 2`,
      count: '2',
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
        list = [
          {
            server: JIRA.server,
            url: JIRA.url,
            mode: JIRA.mode,
            status: 'needs_auth',
          },
          // Known only to the server: the count of two proves that the list was read again.
          SENTRY,
        ];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { services } = renderUserMenu();
    await screen.findByRole('button', { name: MENU_BUTTON });

    await services.mcpConnections.disconnect('jira');

    expect(
      await screen.findByRole('button', {
        name: `${MENU_BUTTON}, to connect: 2`,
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
