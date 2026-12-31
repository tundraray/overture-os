import { http, HttpResponse } from 'msw';
import { IntlProvider } from 'use-intl';
import { expect, it } from 'vitest';

import { createCurrentUserStore } from '@overture-os/client';
import { currentUser } from '@overture-os/contracts/testing';

import { render, server, waitFor } from '../../test-support';
import { silentLogger } from '../../testing/app-platform';

import { TimeZoneSync } from './time-zone-sync';

// Catches: after the computer's zone changes under an open window, the agent and new tasks keep the old one.
// A save lost with the connection would leave the old zone until the window is opened again.
it('a zone that changed after the user was read reaches the server, each zone once, a failed save again on reconnection', async () => {
  const sent: unknown[] = [];
  let refused = false;
  let reconnect = (): void => undefined;

  const live = {
    onReady: (listener: () => void) => {
      reconnect = listener;
      return () => undefined;
    },
  };

  server.use(
    http.put('/api/auth/me/time-zone', async ({ request }) => {
      sent.push(await request.json());
      return new HttpResponse(null, { status: refused ? 500 : 204 });
    }),
  );

  const store = createCurrentUserStore({
    read: () => Promise.resolve(currentUser({ timeZone: 'Europe/Berlin' })),
    logger: silentLogger,
  });

  const inZone = (timeZone: string) => (
    <IntlProvider locale="en" timeZone={timeZone}>
      <TimeZoneSync currentUser={store} live={live} />
    </IntlProvider>
  );

  const { rerender } = render(inZone('Europe/Berlin'));
  await waitFor(() => expect(store.getState().user).not.toBeNull());

  rerender(inZone('Asia/Tokyo'));
  rerender(inZone('Asia/Tokyo'));
  await waitFor(() => expect(sent).toEqual([{ timeZone: 'Asia/Tokyo' }]));

  rerender(inZone('Europe/Berlin'));

  await waitFor(() =>
    expect(sent).toEqual([
      { timeZone: 'Asia/Tokyo' },
      { timeZone: 'Europe/Berlin' },
    ]),
  );

  refused = true;
  rerender(inZone('America/New_York'));
  await waitFor(() => expect(sent).toHaveLength(3));
  refused = false;

  await waitFor(() => {
    reconnect();

    expect(sent.slice(2)).toEqual([
      { timeZone: 'America/New_York' },
      { timeZone: 'America/New_York' },
    ]);
  });
});
