import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import type { CurrentUser } from '@overture-os/contracts';
import {
  currentUser,
  searchResponse,
  threadList,
} from '@overture-os/contracts/testing';

import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';
/** Before every entry of "What's new" and before the tour's release. */
const LONG_AGO = '2026-11-01T09:00:00.000Z';
/** After the tour's release. */
const NEW_HIRE = '2026-12-10T09:00:00.000Z';
/** The newest entry of "What's new": what opening the window saves as seen. */
const NEWEST_ENTRY = 'beside-conversation';

/** The shell's reads for `user`, and the two marks' writes it records. */
function useShell(user: Partial<CurrentUser>) {
  const newsSeen: unknown[] = [];
  const tourDone: string[] = [];

  server.use(
    http.get(`${API}/api/auth/me`, () => HttpResponse.json(currentUser(user))),
    threadListHandler(() => HttpResponse.json(threadList([]))),
    http.put(`${API}/api/auth/me/news-seen`, async ({ request }) => {
      newsSeen.push(await request.json());
      return new HttpResponse(null, { status: 204 });
    }),
    http.put(`${API}/api/auth/me/tour-done`, ({ request }) => {
      tourDone.push(request.method);
      return new HttpResponse(null, { status: 204 });
    }),
  );

  return { newsSeen, tourDone };
}

/** Puts every tour anchor on screen: jsdom gives each element an empty box, so no step would show. */
function layOutTourAnchors(): void {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: Element) {
      return this.hasAttribute('data-tour')
        ? new DOMRect(16, 16, 120, 32)
        : new DOMRect(0, 0, 0, 0);
    },
  );
}

describe('chat-shell / news-and-tour - the "What\'s new" dot and the first-run tour', () => {
  it.each([
    {
      name: 'an unseen entry: the dot, and opening saves the newest as seen',
      newsSeenId: null,
      saved: [{ newsSeenId: NEWEST_ENTRY }],
    },
    {
      name: 'all seen: no dot, and opening saves nothing',
      newsSeenId: NEWEST_ENTRY,
      saved: [],
    },
  ])('$name', async ({ newsSeenId, saved }) => {
    const { newsSeen } = useShell({ createdAt: LONG_AGO, newsSeenId });
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/' });

    const button = await screen.findByRole('button', {
      name: newsSeenId === null ? "What's new, new updates" : "What's new",
    });

    await user.click(button);

    expect(
      await screen.findByRole('dialog', { name: "What's new" }),
    ).toBeInTheDocument();

    await waitFor(() => expect(newsSeen).toEqual(saved));
    expect(button).toHaveAccessibleName("What's new");
  });

  it.each([
    {
      name: 'a new user without the mark: it opens, and «Skip» saves the mark',
      tourDone: false,
      opens: true,
    },
    {
      name: 'a user with the mark: it does not open',
      tourDone: true,
      opens: false,
    },
  ])('$name', async ({ tourDone: hasMark, opens }) => {
    layOutTourAnchors();
    const { tourDone } = useShell({ createdAt: NEW_HIRE, tourDone: hasMark });
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/' });
    await screen.findByText('No chats yet');

    if (!opens) {
      // The tour decides on the first read of the user, which the list's empty state follows.
      await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
      expect(screen.queryByRole('dialog', { name: 'New chat' })).toBeNull();
      expect(tourDone).toEqual([]);
      return;
    }

    const tour = await screen.findByRole('dialog', { name: 'New chat' });
    await user.click(within(tour).getByRole('button', { name: 'Skip' }));

    await waitFor(() => expect(tourDone).toEqual(['PUT']));
    expect(screen.queryByRole('dialog', { name: 'New chat' })).toBeNull();
  });

  it('the tour from the palette closes without writing the mark', async () => {
    layOutTourAnchors();
    // Created before the release: no tour by itself, and no mark either.
    const { tourDone } = useShell({ createdAt: LONG_AGO, tourDone: false });

    server.use(
      http.get(`${API}/api/search`, () =>
        HttpResponse.json(searchResponse([])),
      ),
    );

    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/' });
    await screen.findByText('No chats yet');

    await user.keyboard('{Control>}k{/Control}');

    const palette = await screen.findByRole('dialog', {
      name: 'Command palette',
    });

    await user.type(within(palette).getByRole('combobox'), 'tour');

    await user.click(
      await screen.findByRole('option', { name: /Take the tour again/ }),
    );

    const tour = await screen.findByRole('dialog', { name: 'New chat' });
    await user.click(within(tour).getByRole('button', { name: 'Skip' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'New chat' })).toBeNull(),
    );

    expect(tourDone).toEqual([]);
  });
});
