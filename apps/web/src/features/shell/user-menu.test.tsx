import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider, type ShellServices } from '@overture-os/ui';
import {
  createTestLiveSource,
  ShellActionsContext,
  ShellServicesContext,
  UserMenu,
  type ShellActions,
} from '@overture-os/ui/testing';

import { ThemeProvider } from '@/components/theme-provider';
import { SidebarProvider } from '@/components/ui/sidebar';
import { createWebShellServices } from '@/features/shell/create-web-shell-services';
import { stubLocationAssign } from '@/test/location';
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

  stubLocationAssign(assign);
  const services = createWebShellServices();

  render(
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      enableColorScheme
      disableTransitionOnChange
    >
      <TooltipProvider>
        <SidebarProvider defaultOpen>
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

afterEach(() => {
  localStorage.clear();
  document.documentElement.className = '';
  document.documentElement.style.colorScheme = '';
});

describe('UserMenu — the signed-in user', () => {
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

    expect(
      within(menu).getByRole('menuitem', { name: 'Theme: Graphite' }),
    ).toHaveAttribute('href', '/account#theme');

    expect(within(menu).queryByText(/development/)).toBeNull();

    await user.click(within(menu).getByRole('menuitem', { name: 'Sign out' }));

    await waitFor(() =>
      expect(steps).toEqual(['sign-out', 'assign /login?reason=signed_out']),
    );
  });
});
