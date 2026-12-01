'use client';

import { useAuiState } from '@assistant-ui/react';
import {
  LoaderCircleIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FC } from 'react';

import { Button } from '@/components/ui/button';
import { replyFailureText } from '@/features/admin/access-texts';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import { useShellServices } from '@/features/shell/shell-actions';
import type { ErrorsTranslator } from '@/i18n/catalog';
import { isApiRequestError } from '@/lib/api/api-request';

/** The text of a reply error: by the `ReplyErrorData` toFeed puts on the message, or the generic one. */
function replyErrorText(t: ErrorsTranslator, error: unknown): string {
  if (typeof error !== 'object' || error === null)
    return replyFailureText(t, null, null);
  const reason: unknown = Reflect.get(error, 'reason');
  const model: unknown = Reflect.get(error, 'model');
  return replyFailureText(
    t,
    typeof reason === 'string' ? reason : null,
    typeof model === 'string' ? model : null,
  );
}

/** The retry states of turn-context DD §State Transitions; `idle` is «can retry» while the server offers it. */
type RetryState = 'idle' | 'retrying' | 'started' | 'movedOn' | 'failed';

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
  const isLast = useAuiState((s) => s.message.isLast);
  const retryable = useFeedSelector(
    (state) => state.view?.kind === 'thread' && state.view.chat.retryable,
    false,
  );
  const [state, setState] = useState<RetryState>('idle');
  const textRef = useRef<HTMLParagraphElement>(null);
  const textId = useId();

  // The button left — the retry started or the conversation moved on: focus goes to the block's text (UXRD Accessibility).
  useEffect(() => {
    if (state === 'started' || state === 'movedOn') textRef.current?.focus();
  }, [state]);

  const offered = isLast && retryable;
  const showButton =
    state === 'retrying' ||
    (offered && (state === 'idle' || state === 'failed'));

  const retry = async (): Promise<void> => {
    if (feed === null || state === 'retrying') return;
    setState('retrying');
    announcer.getState().announce('announce.retrying');
    try {
      // The store logs a refusal and shows a deleted conversation on THREAD_NOT_FOUND.
      await feed.retry();
      setState('started');
    } catch (cause) {
      setState(
        isApiRequestError(cause) && cause.code === 'RETRY_NOT_AVAILABLE'
          ? 'movedOn'
          : 'failed',
      );
    }
  };

  return (
    <div
      data-slot="message-error"
      className="border-destructive-border bg-destructive-subtle mt-2 flex items-start gap-2 rounded-md border p-3 text-sm"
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
            aria-label={tChat('replyRetry.name')}
            aria-describedby={textId}
            aria-disabled={state === 'retrying' || undefined}
            className="aria-disabled:opacity-50"
            onClick={() => void retry()}
          >
            {state === 'retrying' ? (
              <LoaderCircleIcon aria-hidden className="size-3.5 animate-spin" />
            ) : (
              <RotateCcwIcon aria-hidden className="size-3.5" />
            )}
            {tChat('replyRetry.action')}
          </Button>
        )}
        {state === 'movedOn' && (
          <p role="status" className="text-muted-foreground text-xs">
            {tChat('replyRetry.movedOn')}
          </p>
        )}
        {state === 'failed' && showButton && (
          <p role="alert" className="text-destructive text-xs">
            {tChat('replyRetry.failed')}
          </p>
        )}
      </div>
    </div>
  );
};
