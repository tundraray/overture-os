'use client';

import { useAuiState } from '@assistant-ui/react';
import { isCliReplyFailure } from '@overture-os/client';
import { ReplyError } from '../../../reply-error';
import { CliReplyError } from '../cli/cli-reply-error';
import { useFeed, useFeedSelector } from '../feed/feed-context';
import { useShellServices } from '../../../lib/shell/shell-services';
import { runningLink } from '../../library/library-errors';

/** A string field of the `ReplyErrorData` the feed build puts on the message; null when it has none. */
function errorField(error: unknown, name: string): string | null {
  const value: unknown =
    typeof error === 'object' && error !== null
      ? Reflect.get(error, name)
      : null;
  return typeof value === 'string' ? value : null;
}

export function ReplyErrorBlock() {
  const feed = useFeed();
  const { announcer } = useShellServices();
  const error = useAuiState((s) =>
    s.message.status?.type === 'incomplete'
      ? s.message.status.error
      : undefined,
  );
  const isLast = useAuiState((s) => s.message.isLast);
  const retryable = useFeedSelector(
    (s) => s.view?.kind === 'thread' && s.view.chat.retryable,
    false,
  );
  const agentName = useFeedSelector(
    (s) => s.view?.training?.agentName ?? null,
    null,
  );
  const reason = errorField(error, 'reason');
  if (isCliReplyFailure(reason))
    return (
      <CliReplyError
        reason={reason}
        detail={errorField(error, 'detail')}
        resetAt={errorField(error, 'resetAt')}
      />
    );
  return (
    <ReplyError
      reason={reason}
      model={errorField(error, 'model')}
      isLast={isLast}
      retryable={retryable && feed !== null}
      agentName={agentName}
      runningLink={runningLink}
      onRetry={async () => {
        announcer.getState().announce('announce.retrying');
        await feed?.retry();
      }}
    />
  );
}
