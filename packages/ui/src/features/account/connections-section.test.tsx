import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { toast } from 'sonner';
import { afterEach, describe, expect, it } from 'vitest';

import { mcpConnectUrl } from '@overture-os/client';
import type { McpConnection } from '@overture-os/contracts';

import type { AppPlatform } from '../../app-platform';
import {
  render,
  screen,
  server,
  ShellServicesProvider,
  waitFor,
  within,
} from '../../test-support';
import { TestAppPlatform } from '../../testing/app-platform';
import { Toaster } from '../../toaster';

import { ConnectionsSection } from './connections-section';

/** A page that a sign-in leaves and returns to with its outcome in the address. */
const PAGE: Partial<AppPlatform> = {
  useSearch: () => new URLSearchParams(window.location.search),
  address: () => window.location.pathname + window.location.search,
  replaceAddress: (address) => window.history.replaceState(null, '', address),
  useMcpSignIn: (target) => ({
    href: mcpConnectUrl(target.server),
    failed: false,
  }),
};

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

function serveConnections(list: McpConnection[]): void {
  server.use(http.get('/api/mcp/connections', () => HttpResponse.json(list)));
}

function renderSection(): void {
  render(
    <TestAppPlatform overrides={PAGE}>
      <ShellServicesProvider>
        <ConnectionsSection />
        <Toaster />
      </ShellServicesProvider>
    </TestAppPlatform>,
  );
}

const rowOf = (name: string): HTMLElement =>
  screen.getByRole('listitem', { name });

describe('«Connections» (MA-01): a row per server with its badge and action, and the OAuth return', () => {
  afterEach(() => {
    // sonner keeps its toasts in a module store: one test's toast must not reach the next.
    toast.dismiss();
    window.history.replaceState(null, '', '/');
  });

  // AC-14.1, AC-14.3, AC-14.4: «Connect» is a link to the connect route; «Disconnect» sends DELETE and flips the row.
  it('shows each server with its state and action; «Disconnect» sends DELETE and the row turns to «Sign-in needed»', async () => {
    serveConnections([SENTRY, JIRA]);
    let deleted: string | undefined;
    server.use(
      http.delete('/api/mcp/connections/:server', ({ params }) => {
        deleted = String(params.server);
        serveConnections([
          SENTRY,
          {
            server: JIRA.server,
            url: JIRA.url,
            mode: JIRA.mode,
            status: 'needs_auth',
          },
        ]);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderSection();

    const sentry = await screen.findByRole('listitem', { name: 'sentry' });
    expect(within(sentry).getByText('mcp.sentry.dev')).toBeInTheDocument();
    expect(within(sentry).getByText('Sign-in needed')).toBeInTheDocument();
    expect(
      within(sentry).getByRole('link', { name: 'Connect' }),
    ).toHaveAttribute('href', '/api/mcp/connections/sentry/connect');
    const jira = rowOf('jira');
    expect(within(jira).getByText('Connected')).toBeInTheDocument();

    await user.click(within(jira).getByRole('button', { name: 'Disconnect' }));

    expect(await within(jira).findByText('Sign-in needed')).toBeInTheDocument();
    expect(deleted).toBe('jira');
    const connect = within(jira).getByRole('link', { name: 'Connect' });
    expect(connect).toHaveAttribute(
      'href',
      '/api/mcp/connections/jira/connect',
    );
    await waitFor(() => expect(connect).toHaveFocus());
    expect(
      await screen.findByText('jira account disconnected'),
    ).toBeInTheDocument();
  });

  // AC-14.3, AC-14.5, UXRD Accessibility «Return to «My access» after connecting»: focus on the row's button.
  // A return without `server` has no row: no focus move, the alert stands above the list.
  it.each([
    {
      name: 'connected → notice',
      search: '?connected=jira',
      focus: { row: 'jira', role: 'button', name: 'Disconnect' },
      notice: 'jira account connected',
      alert: null,
    },
    {
      name: 'error=connect_failed → MC-8 under the row',
      search: '?error=connect_failed&server=sentry',
      focus: { row: 'sentry', role: 'link', name: 'Connect' },
      notice: null,
      alert: {
        row: 'sentry',
        text: "Couldn't connect the sentry account: sign-in was canceled or not finished. Try again.",
      },
    },
    {
      name: "error=connect_failed without a server → the section's alert",
      search: '?error=connect_failed',
      focus: null,
      notice: null,
      alert: {
        row: null,
        text: "Couldn't connect the account. Try again.",
      },
    },
  ] as const)('return $name', async ({ search, focus, notice, alert }) => {
    window.history.replaceState(null, '', `/account${search}`);
    serveConnections([SENTRY, JIRA]);
    renderSection();

    await screen.findByRole('listitem', { name: 'sentry' });
    if (focus !== null) {
      const target = within(rowOf(focus.row)).getByRole(focus.role, {
        name: focus.name,
      });
      await waitFor(() => expect(target).toHaveFocus());
    }
    if (notice !== null)
      expect(await screen.findByText(notice)).toBeInTheDocument();
    if (alert === null)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    else {
      const scope = alert.row === null ? screen : within(rowOf(alert.row));
      expect(scope.getByRole('alert')).toHaveTextContent(alert.text);
    }
    expect(window.location.pathname).toBe('/account');
    expect(window.location.search).toBe('');
  });
});
