/** For useSyncExternalStore snapshots that have no events to listen to. */
export const noSubscription = (): (() => void) => () => {};
