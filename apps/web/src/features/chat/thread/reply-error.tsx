'use client';

import { useAuiState } from '@assistant-ui/react';
import {
  LoaderCircleIcon,
  PlayIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FC,
  type ReactNode,
} from 'react';
import {
  ThreadsErrorCodeSchema,
  TrainingErrorCode,
} from '@overture-os/contracts';

import { Button } from '@/components/ui/button';
import { replyFailureText } from '@/features/account/access-texts';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import { useShellServices } from '@/lib/shell/shell-services';
import { describeLibraryError } from '@/features/library/library-errors';
import type { ErrorsTranslator } from '@/i18n/catalog';
import { isApiRequestError } from '@/lib/api/api-request';

/** A string field of the `ReplyErrorData` the feed build puts on the message; null when it has none. */
function errorField(error: unknown, name: string): string | null {
  const value: unknown =
    typeof error === 'object' && error !== null
      ? Reflect.get(error, name)
      : null;
  return typeof value === 'string' ? value : null;
}

/**
 * The text of a reply error: MC-11 naming the failed call's model by the `ReplyErrorData` the feed build puts on the message
 * (turn-context KD-8), the form without the name when it has none, or the generic one.
 */
function replyErrorText(t: ErrorsTranslator, error: unknown): string {
  return replyFailureText(
    t,
    errorField(error, 'reason'),
    errorField(error, 'model'),
  );
}

/**
 * The retry states of turn-context DD §State Transitions; `idle` is «can retry» while the server offers it. `refused` —
 * a trainer's conversation refused the retry with a reason (trainer-continue MC-3); the button stays.
 */
type RetryState =
  'idle' | 'retrying' | 'started' | 'movedOn' | 'failed' | 'refused';

/**
 * TH-08 under a failed reply: a fixed text by the root's failure reason (MC-11) — never the server or model error
 * text. «Try again» (TC-04) only on the feed's last message while the conversation view says `retryable`
 * (turn-context KD-4, Invariant 1): an agent page and a sub-agent have no conversation view, and a quota or disabled
 * account failure comes with `retryable` false.
 */
export const ReplyErrorBlock: FC = () => {
  const t = useTranslations('errors');
  const tChat = useTranslations('chat');
  const feed = useFeed();
  const { announcer } = useShellServices();
  const error = useAuiState((s) =>
    s.message.status?.type === 'incomplete'
      ? s.message.status.error
      : undefined,
  );
  // A spent turn limit stops the reply, not fails it: the same retry goes on from where the agent stopped, with its turns anew.
  const continues = errorField(error, 'reason') === 'turn_limit';
  const RetryIcon = continues ? PlayIcon : RotateCcwIcon;
  const isLast = useAuiState((s) => s.message.isLast);
  const retryable = useFeedSelector(
    (state) => state.view?.kind === 'thread' && state.view.chat.retryable,
    false,
  );
  const agentName = useFeedSelector(
    (state) => state.view?.training?.agentName ?? null,
    null,
  );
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
    if (feed === null || state === 'retrying') return;
    setState('retrying');
    announcer.getState().announce('announce.retrying');
    try {
      // The store logs a refusal and shows a deleted conversation on THREAD_NOT_FOUND.
      await feed.retry();
      setState('started');
    } catch (cause) {
      const code = isApiRequestError(cause) ? cause.code : undefined;
      // trainer-continue Flow 2: a closed trainer's conversation — the store re-read the view, the button leaves with it.
      if (code === TrainingErrorCode.TRAINER_NOT_ACCEPTING) {
        setState('idle');
        return;
      }
      if (code === ThreadsErrorCodeSchema.enum.RETRY_NOT_AVAILABLE) {
        setState('movedOn');
        return;
      }
      const refused = describeLibraryError(t, cause, {
        where: 'retry',
        ...(agentName !== null && { name: agentName }),
      });
      setRefusal(refused?.text ?? null);
      setState(refused === null ? 'failed' : 'refused');
    }
  };

  return (
    <div
      data-slot="message-error"
      className="border-destructive-border bg-destructive-subtle mt-2 flex items-start gap-2 rounded-md border p-3 text-ui"
    >
      <TriangleAlertIcon
        aria-hidden
        className="text-destructive mt-0.5 size-4 shrink-0"
      />
      <div className="flex min-w-0 flex-col items-start gap-2">
        <p
          ref={textRef}
          id={textId}
          role="alert"
          tabIndex={-1}
          className="text-foreground min-w-0 outline-none"
        >
          {replyErrorText(t, error)}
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
      </div>
    </div>
  );
};
