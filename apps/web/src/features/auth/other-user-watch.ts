import type { StoreApi } from 'zustand/vanilla';

type ReadUser = { user: { id: string } | null };

/**
 * Notices that another user has signed in to this browser: the tabs share one session cookie, so a tab left open by
 * the previous user would go on under the new one's session, its live stream included. Every tab tells the others its
 * user's id once it has read it; a tab whose user is another one calls `onOtherUser`. Returns the stop.
 */
export function watchOtherUser({
  currentUser,
  onOtherUser,
}: {
  currentUser: Pick<StoreApi<ReadUser>, 'getState' | 'subscribe'>;
  onOtherUser: () => void;
}): () => void {
  const channel = new BroadcastChannel('signed-in-user');

  channel.onmessage = (message: MessageEvent<unknown>) => {
    const { user } = currentUser.getState();
    if (user !== null && message.data !== user.id) onOtherUser();
  };

  const tell = ({ user }: ReadUser): void => {
    if (user !== null) channel.postMessage(user.id);
  };

  tell(currentUser.getState());

  const unsubscribe = currentUser.subscribe((state, previous) => {
    if (previous.user === null) tell(state);
  });

  return () => {
    unsubscribe();
    channel.close();
  };
}
