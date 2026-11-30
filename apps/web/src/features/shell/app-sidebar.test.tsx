import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, onTestFinished } from 'vitest';
import { threadList, threadSummary } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';

/** Length of the emulated drawer exit animation. */
const EXIT_ANIMATION_MS = 100;

/**
 * jsdom has no Web Animations, so base-ui unmounts a closed drawer at once. A browser keeps it mounted for the
 * exit transition and returns focus (`finalFocus`) only after it ends — later than the frame in which the shell
 * focuses its target. Every element here reports one finite animation that finishes after EXIT_ANIMATION_MS.
 */
function emulateExitAnimation(): void {
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value: () => [
      {
        finished: new Promise((resolve) =>
          setTimeout(resolve, EXIT_ANIMATION_MS),
        ),
        effect: {
          getTiming: () => ({ duration: EXIT_ANIMATION_MS, iterations: 1 }),
        },
        pending: false,
        playState: 'finished',
      },
    ],
  });
  onTestFinished(() => {
    Reflect.deleteProperty(Element.prototype, 'getAnimations');
  });
}

/** Lets the emulated exit animation end, so the drawer's return focus has run. */
const afterExitAnimation = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, EXIT_ANIMATION_MS * 2));

describe('AppSidebar — mobile shelf (SB-13, AC-10.2)', () => {
  it('«Menu» opens the «Chat history» dialog focused on «New chat»; Esc closes it and focus returns to «Menu»', async () => {
    server.use(
      http.get(`${API}/api/threads`, () => HttpResponse.json(threadList([]))),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/', width: 375, pointer: 'coarse' });

    expect(screen.queryByRole('dialog', { name: 'Chat history' })).toBeNull();
    const menu = screen.getByRole('button', { name: 'Menu' });

    // A tap in mobile Safari does not focus the button: focus stays on <body> when the drawer opens,
    // so returning focus to «Menu» has to be explicit rather than "the previously focused element".
    fireEvent.click(menu);
    expect(menu).not.toHaveFocus();

    const drawer = await screen.findByRole('dialog', { name: 'Chat history' });
    expect(drawer).toHaveAttribute('aria-modal', 'true');
    await waitFor(() =>
      expect(
        within(drawer).getByRole('button', { name: 'New chat' }),
      ).toHaveFocus(),
    );
    // SB-13: «Close menu» is the shelf's first Tab stop, before the rail and «New chat».
    expect(drawer.querySelector('a[href], button')).toBe(
      within(drawer).getByRole('button', { name: 'Close menu' }),
    );

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Chat history' })).toBeNull(),
    );
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveFocus();
  });

  // AC-10.3: "When a conversation is picked in the drawer, the system shall close the drawer, open the conversation, focus on the header h1."
  it('a thread picked in the drawer closes it and focuses the page h1, not «Menu»', async () => {
    server.use(
      http.get(`${API}/api/threads`, () =>
        HttpResponse.json(
          threadList([threadSummary({ id: 'b', title: 'Conversation B' })]),
        ),
      ),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/', width: 375, pointer: 'coarse' });

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const drawer = await screen.findByRole('dialog', { name: 'Chat history' });
    const link = await within(drawer).findByRole('link', {
      name: 'Conversation B',
    });
    // The router is a spy: keep jsdom from following the href.
    link.addEventListener('click', (event) => event.preventDefault());

    emulateExitAnimation();
    await user.click(link);

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Chat history' })).toBeNull(),
    );
    await afterExitAnimation();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  // UXRD 7.4: SB-03 «New chat» with a coarse pointer focuses HD-03; the drawer must not pull focus back to «Menu».
  it('SB-03 «New chat» in the drawer closes it and focuses the page h1, not «Menu»', async () => {
    server.use(
      http.get(`${API}/api/threads`, () => HttpResponse.json(threadList([]))),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/', width: 375, pointer: 'coarse' });

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const drawer = await screen.findByRole('dialog', { name: 'Chat history' });

    emulateExitAnimation();
    await user.click(within(drawer).getByRole('button', { name: 'New chat' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Chat history' })).toBeNull(),
    );
    await afterExitAnimation();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });
});
