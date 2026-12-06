import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { currentUser, threadList } from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { SIDEBAR_ID } from './nav-rail';

const API = 'http://api.test';

function serveShell(isAdmin: boolean): void {
  server.use(
    threadListHandler(() => HttpResponse.json(threadList([]))),
    http.get(`${API}/api/auth/me`, () =>
      HttpResponse.json(currentUser({ isAdmin })),
    ),
  );
}

describe('NavRail — the admin panel entry (RL-03, shell-layout AC-04.2)', () => {
  it.each([
    { who: 'an administrator', isAdmin: true, inRail: true },
    { who: 'an employee without the right', isAdmin: false, inRail: false },
  ])(
    '$who: «Admin panel» in «Sections» = $inRail, never in the user menu',
    async ({ isAdmin, inRail }) => {
      serveShell(isAdmin);
      const user = userEvent.setup();
      renderWithRuntime({ pathname: '/' });

      const avatar = await screen.findByRole('button', {
        name: 'User menu Anna Smith',
      });
      const rail = screen.getByRole('navigation', { name: 'Sections' });
      const entry = within(rail).queryByRole('link', { name: 'Admin panel' });
      if (inRail) expect(entry).toHaveAttribute('href', '/admin/users');
      else expect(entry).toBeNull();

      await user.click(avatar);
      const menu = await screen.findByRole('menu');
      expect(
        within(menu).queryByRole('menuitem', { name: 'Admin panel' }),
      ).toBeNull();
    },
  );
});

describe('NavRail — HD-02 sidebar toggle (AC-07.1, shell-layout AC-04.3)', () => {
  it('«Sidebar» collapses the card to the rail alone and reports it in aria-expanded', async () => {
    serveShell(false);
    const user = userEvent.setup();
    const { container } = renderWithRuntime({ pathname: '/' });
    const sidebar = container.querySelector('[data-slot="sidebar"]');
    const toggle = screen.getByRole('button', { name: 'Sidebar' });

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-controls', SIDEBAR_ID);
    expect(toggle).toHaveAttribute('aria-keyshortcuts', 'Control+B Meta+B');
    expect(sidebar).toHaveAttribute('data-state', 'expanded');

    await user.click(toggle);

    await waitFor(() =>
      expect(toggle).toHaveAttribute('aria-expanded', 'false'),
    );
    expect(sidebar).toHaveAttribute('data-state', 'collapsed');
    // The controlled card stays mounted; the rail with its sections stays reachable.
    expect(container.querySelector(`#${SIDEBAR_ID}`)).not.toBeNull();
    expect(
      within(screen.getByRole('navigation', { name: 'Sections' })).getByRole(
        'link',
        { name: 'Agents' },
      ),
    ).toBeInTheDocument();
  });
});
