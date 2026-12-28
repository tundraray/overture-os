'use client';

import {
  ConversationOutline,
  useConversationOutline,
  isMobileViewport,
} from '@overture-os/ui';
import { useReloadOnChange } from '@/components/session-task-list';
import { useShellServices } from '@/lib/shell/shell-services';
import { readErrors } from '@/hooks/use-resource';

export function OutlineTab({ threadId }: { threadId: string | null }) {
  const { apiClient, feedTargets, panel } = useShellServices();
  const outline = useConversationOutline(
    threadId,
    apiClient.getThreadOutline,
    readErrors,
  );
  useReloadOnChange(threadId, outline.reload);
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
