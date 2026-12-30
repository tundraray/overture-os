'use client';

import { ArrowUpRightIcon, CircleXIcon } from 'lucide-react';
import { useEffect, useId, type ReactNode } from 'react';
import { useFormatter, useNow, useTranslations } from 'use-intl';

import { describeApiError, messagePath } from '@overture-os/client';
import { threadPath, type TrackerRun } from '@overture-os/contracts';

import { useLogger } from '../../app-platform';
import { ConversationStateLabel } from '../../conversation-state';
import { formatTimeAgo } from '../../formats';
import { useShellServices } from '../../lib/shell/shell-services';
import { ShellLink } from '../../shell-link';

import { FoldedAnswer } from './folded-answer';
import { useRunProblem } from './use-run-problem';

/** "2 hours ago" is counted again every minute. */
const AGO_INTERVAL_MS = 60_000;

/** The last run: the agent's answer, or why there is none yet, and the way to its chat. */
export function LastRun({
  run,
  waiting,
}: {
  run: TrackerRun;
  /** Its chat waits for the user. */
  waiting: boolean;
}) {
  const t = useTranslations('tracker.run');
  const tFormats = useTranslations('formats');
  const format = useFormatter();
  const now = useNow({ updateInterval: AGO_INTERVAL_MS });
  const headingId = useId();
  const problem = useRunProblem()(run);
  useMarkSeen(run);

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-1">
        <h3 id={headingId} className="text-ui font-medium">
          {t('last')}
        </h3>
        <span className="text-caption text-muted-foreground tabular-nums">
          · {formatTimeAgo(format, tFormats, run.at, now)}
        </span>
      </div>
      {run.refusal === null && run.answer !== null ? (
        // A new answer starts folded again.
        <FoldedAnswer key={run.id} text={run.answer.text}>
          <ChatLink run={run} />
        </FoldedAnswer>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {problem === null ? (
            <WorkState state={waiting ? 'waiting_for_you' : 'working'} />
          ) : (
            <p className="flex min-w-0 items-start gap-1 text-caption text-destructive">
              <CircleXIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 wrap-break-word">{problem}</span>
            </p>
          )}
          <ChatLink run={run} />
        </div>
      )}
    </section>
  );
}

function WorkState({ state }: { state: 'waiting_for_you' | 'working' }) {
  const t = useTranslations('shell.thread.state');
  return (
    <p className="flex min-w-0">
      <ConversationStateLabel state={state} label={t(state)} />
      <span className="sr-only">{t(state)}</span>
    </p>
  );
}

/** To the run's answer in its chat, or to the chat while there is none; nothing for a run no chat took. */
function ChatLink({ run }: { run: TrackerRun }): ReactNode {
  const t = useTranslations('tracker.run');
  const { conversation, answer } = run;
  if (conversation === null) return null;
  if (conversation.deleted)
    return (
      <span className="ml-auto text-caption text-muted-foreground">
        {t('chatDeleted')}
      </span>
    );
  return (
    <ShellLink
      href={
        answer === null
          ? threadPath(conversation.id)
          : messagePath(conversation.id, answer.seq)
      }
      className="ml-auto flex shrink-0 items-center gap-1 rounded-sm text-ui text-muted-foreground hover:text-foreground touch:min-h-10"
    >
      {t('openChat')}
      <ArrowUpRightIcon aria-hidden className="size-3.5" />
    </ShellLink>
  );
}

/** Marks the shown answer as read in its chat, once: a failed mark waits for the next opening of the task. */
function useMarkSeen({ conversation, answer, unread }: TrackerRun): void {
  const { apiClient } = useShellServices();
  const logger = useLogger();
  const threadId =
    unread && conversation?.deleted === false ? conversation.id : null;
  const seq = answer?.seq ?? null;
  useEffect(() => {
    if (threadId === null || seq === null) return;
    apiClient.markSeen(threadId, seq).catch((cause: unknown) =>
      logger.warn('tracker: answer not marked as read', {
        threadId,
        seq,
        ...describeApiError(cause),
      }),
    );
  }, [threadId, seq, apiClient, logger]);
}
