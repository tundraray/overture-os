'use client';

import {
  LoaderCircleIcon,
  PlayIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { threadRefusal, type ThreadRefusal } from '@overture-os/client';
import {
  threadPath,
  ThreadsErrorCodeSchema,
  TrainingErrorCode,
} from '@overture-os/contracts';

import { Button } from './button';
import { replyFailureText, type ErrorsTranslator } from './reply-failure';
import { ShellLink } from './shell-link';

/** The link to the conversation a running test run is in, for a `t.rich` text's `<link>`. */
export const runningLink = (id: string, children: ReactNode): ReactNode => (
  <ShellLink href={threadPath(id)} className="underline underline-offset-2">
    {children}
  </ShellLink>
);

/**
 * Why a trainer's conversation refused a message (`send`) or a retry (`retry`); `null` — no reason
 * of its own: the place's general failure text. `name` — the agent being trained. A running test run is named by a link
 * to its conversation. A closed conversation names only a deleted agent, and only for a message: a retry it refuses
 * leaves with the re-read view.
 */
export function trainerRefusal(
  t: ErrorsTranslator,
  error: Pick<ThreadRefusal, 'code' | 'reason' | 'testRun'>,
  action: 'send' | 'retry',
  name: string | undefined,
): ReactNode {
  switch (error.code) {
    case TrainingErrorCode.TRAINING_FORBIDDEN:
      return t('library.trainer.forbidden', { action });
    case TrainingErrorCode.SELF_LEARNING_OFF:
      return t('library.trainer.selfLearningOff', { action });
    case TrainingErrorCode.TRAINING_RUNNING:
      return name === undefined
        ? null
        : t('library.trainer.trainingRunning', { action, name });
    case TrainingErrorCode.TEST_RUN_RUNNING: {
      const running = error.testRun;
      if (running === undefined) return null;
      return t.rich('library.trainer.testRunRunning', {
        action,
        title: running.title,
        link: (children) => runningLink(running.id, children),
      });
    }
    case TrainingErrorCode.TRAINER_NOT_ACCEPTING:
      return action === 'send' && error.reason === 'agent_deleted'
        ? t('library.trainer.agentDeleted')
        : null;
    default:
      return null;
  }
}

/** The block under a failed reply: the sign of an error, and its text with what the user can do in a column. */
export function ReplyErrorFrame({ children }: { children: ReactNode }) {
  return (
    <div
      data-slot="message-error"
      className="border-destructive-border bg-destructive-subtle mt-2 flex items-start gap-2 rounded-md border p-3 text-ui"
    >
      <TriangleAlertIcon
        aria-hidden
        className="text-destructive mt-0.5 size-4 shrink-0"
      />
      <div className="flex min-w-0 flex-col items-start gap-2">{children}</div>
    </div>
  );
}

type RetryState =
  'idle' | 'retrying' | 'started' | 'movedOn' | 'failed' | 'refused';

/**
 * TH-08 under a failed reply: a fixed text by the root's failure reason (MC-11) — never the server or model error
 * text. «Try again» (TC-04) only on the feed's last message while the conversation view says `retryable`
 * (turn-context KD-4, Invariant 1): a sub-agent has no conversation view, and a quota or disabled
 * account failure comes with `retryable` false.
 */
export function ReplyError({
  reason,
  model,
  isLast,
  retryable,
  agentName,
  onRetry,
}: {
  reason: string | null;
  model: string | null;
  isLast: boolean;
  retryable: boolean;
  agentName: string | null;
  onRetry: () => Promise<void>;
}) {
  const t = useTranslations('errors');
  const tChat = useTranslations('chat');
  const continues = reason === 'turn_limit';
  const RetryIcon = continues ? PlayIcon : RotateCcwIcon;
  const [state, setState] = useState<RetryState>('idle');
  const [refusal, setRefusal] = useState<ReactNode>(null);
  const textRef = useRef<HTMLParagraphElement>(null);
  const textId = useId();

  // The button left — the retry started or the conversation moved on: focus goes to the block's text (UXRD Accessibility).
  useEffect(() => {
    if (state === 'started' || state === 'movedOn') textRef.current?.focus();
  }, [state]);

  const offered = isLast && retryable;
  const showButton =
    state === 'retrying' ||
    (offered &&
      (state === 'idle' || state === 'failed' || state === 'refused'));

  const retry = async (): Promise<void> => {
    if (state === 'retrying') return;
    setState('retrying');
    try {
      // The store logs a refusal and shows a deleted conversation on THREAD_NOT_FOUND.
      await onRetry();
      setState('started');
    } catch (cause) {
      const failure = threadRefusal(cause);
      const code = failure?.code;
      // trainer-continue Flow 2: a closed trainer's conversation — the store re-read the view, the button leaves with it.
      if (code === TrainingErrorCode.TRAINER_NOT_ACCEPTING) {
        setState('idle');
        return;
      }
      if (code === ThreadsErrorCodeSchema.enum.RETRY_NOT_AVAILABLE) {
        setState('movedOn');
        return;
      }
      const refused = failure
        ? trainerRefusal(t, failure, 'retry', agentName ?? undefined)
        : null;
      setRefusal(refused);
      setState(refused === null ? 'failed' : 'refused');
    }
  };

  return (
    <ReplyErrorFrame>
      <p
        ref={textRef}
        id={textId}
        role="alert"
        tabIndex={-1}
        className="text-foreground min-w-0 outline-none"
      >
        {replyFailureText(t, reason, model)}
      </p>
      {showButton && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={tChat(
            continues ? 'replyRetry.continueName' : 'replyRetry.name',
          )}
          aria-describedby={textId}
          aria-disabled={state === 'retrying' || undefined}
          className="aria-disabled:opacity-50"
          onClick={() => void retry()}
        >
          {state === 'retrying' ? (
            <LoaderCircleIcon aria-hidden className="size-3.5 animate-spin" />
          ) : (
            <RetryIcon aria-hidden className="size-3.5" />
          )}
          {tChat(continues ? 'replyRetry.continue' : 'replyRetry.action')}
        </Button>
      )}
      {state === 'movedOn' && (
        <p role="status" className="text-muted-foreground text-caption">
          {tChat('replyRetry.movedOn')}
        </p>
      )}
      {state === 'failed' && showButton && (
        <p role="alert" className="text-destructive text-caption">
          {tChat('replyRetry.failed')}
        </p>
      )}
      {state === 'refused' && showButton && (
        <p role="alert" className="text-destructive text-caption">
          {refusal}
        </p>
      )}
    </ReplyErrorFrame>
  );
}
