import type { AssistantState } from '@assistant-ui/react';

type ThreadsState = AssistantState['threads'];

/** The list item of the open conversation: the main thread by its local or its remote id. */
export const mainItemOf = (
  threads: Pick<ThreadsState, 'threadItems' | 'mainThreadId'>,
) =>
  threads.threadItems.find(
    (item) =>
      item.id === threads.mainThreadId ||
      item.remoteId === threads.mainThreadId,
  );

/** `mainItemOf` as a runtime state selector. */
export const selectMainItem = (s: AssistantState) => mainItemOf(s.threads);
