import { afterEach, expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';

import { watchOtherUser } from './other-user-watch';

const stops: (() => void)[] = [];

/** A tab of the browser whose user is not read yet. */
function openTab() {
  const currentUser = createStore<{ user: { id: string } | null }>(() => ({
    user: null,
  }));

  const onOtherUser = vi.fn();
  stops.push(watchOtherUser({ currentUser, onOtherUser }));
  return {
    onOtherUser,
    read: (id: string) => currentUser.setState({ user: { id } }),
  };
}

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

// Catches: a tab left open by one user that goes on under the session of the next one, his live stream included.
it('a tab learns that another user has signed in, and tabs of one user leave each other alone', async () => {
  const left = openTab();
  const sameUser = openTab();
  left.read('user-a');
  sameUser.read('user-a');

  const next = openTab();
  next.read('user-b');

  await vi.waitFor(() => expect(left.onOtherUser).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(sameUser.onOtherUser).toHaveBeenCalledOnce());
  expect(next.onOtherUser).not.toHaveBeenCalled();
});
