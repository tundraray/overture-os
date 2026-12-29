'use client';

import {
  ConversationOutline,
  useConversationOutline,
} from '../../../conversation-outline';
import { isMobileViewport } from '../../../sidebar';
import { useReloadOnThreadChange } from '../../../session-task-list';
import { useShellServices } from '../../../lib/shell/shell-services';
import { useReadErrors } from '../../../read-errors';

export function OutlineTab({ threadId }: { threadId: string | null }) {
  const readErrors = useReadErrors();
  const { apiClient, feedTargets, panel } = useShellServices();
  const outline = useConversationOutline(
    threadId,
    apiClient.getThreadOutline,
    readErrors,
  );
  useReloadOnThreadChange(threadId, outline.reload);
  return (
    <ConversationOutline
      outline={outline}
      showMessage={(seq) => {
        if (threadId === null) return;
        if (isMobileViewport() && panel.getState().open) panel.toggle();
        feedTargets.open({
          kind: 'place',
          source: { kind: 'thread', threadId },
          seq,
          callId: null,
          opener: { kind: 'outline' },
        });
      }}
    />
  );
}
