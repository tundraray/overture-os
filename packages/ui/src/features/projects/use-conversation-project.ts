'use client';

import {
  useConversationFeed,
  useMainViewState,
} from '../../lib/shell/main-view-state';
import { useShellServices } from '../../lib/shell/shell-services';
import { useFeedStoreSelector } from '../chat/feed/feed-context';

/**
 * The project of the open conversation, `null` outside projects and `undefined` while it is not known; one just started
 * in a project has it before its first read.
 */
export function useConversationProject(): string | null | undefined {
  const { mainRemoteId } = useMainViewState();
  const { listAdapter } = useShellServices();

  const read = useFeedStoreSelector(
    useConversationFeed(),
    ({ view }) => {
      if (view === null) return undefined;

      return view.kind === 'thread' ? view.projectId : null;
    },
    undefined,
  );

  const created =
    mainRemoteId === undefined
      ? undefined
      : listAdapter.createdCustom(mainRemoteId);

  return read ?? (created === undefined ? read : created.projectId);
}
