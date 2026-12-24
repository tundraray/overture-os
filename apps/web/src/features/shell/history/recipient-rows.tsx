'use client';

import {
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { XIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ThreadsErrorCodeSchema } from '@overture-os/contracts';
import { AgentStatus } from '@/components/agent-status';
import { StateBadge } from '@/components/state-badge';
import { Button } from '@/components/ui/button';
import { describeLibraryError } from '@/features/library/library-errors';
import { failedText } from '@/i18n/server-text';
import { isApiRequestError } from '@/lib/api/api-request';
import type { MessageRecipient } from './message-recipients';

/** A recipient with its send key: the server drops a repeat of a message it has already taken under this key. */
export type Recipient = MessageRecipient & { sendKey: string };

/** A recipient after a send; without a refusal the conversation has the message. */
export type AnsweredRecipient = Recipient & {
  refusal: { cause: unknown } | null;
};

export const isAccepted = (
  row: Recipient | AnsweredRecipient,
): row is AnsweredRecipient => 'refusal' in row && row.refusal === null;

/** "✕" is leaving with its row: focus goes to the next row's one, else the previous one's. */
function focusNeighbour({ currentTarget }: MouseEvent<HTMLElement>): void {
  const row = currentTarget.closest('li');
  (row?.nextElementSibling ?? row?.previousElementSibling)
    ?.querySelector('button')
    ?.focus();
}

/**
 * The conversations a message goes to, the refused ones first. The list scrolls by itself; with no "✕" to carry focus
 * into it, a list that scrolls takes focus itself, so the arrow keys scroll it.
 */
export function RecipientRows({
  labelId,
  rows,
  onRemove,
}: {
  labelId: string;
  rows: readonly (Recipient | AnsweredRecipient)[];
  /** `null` — nobody can be removed now. */
  onRemove: ((id: string) => void) | null;
}) {
  const t = useTranslations('shell.thread');
  const listRef = useRef<HTMLUListElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list !== null) setScrolls(list.scrollHeight > list.clientHeight);
  }, [rows]);
  const ordered = [...rows].sort(
    (a, b) => Number(isAccepted(a)) - Number(isAccepted(b)),
  );
  return (
    <ul
      ref={listRef}
      aria-labelledby={labelId}
      tabIndex={scrolls && onRemove === null ? 0 : undefined}
      className="flex max-h-60 flex-col overflow-y-auto"
    >
      {ordered.map((row) => {
        const title = row.title ?? t('untitled');
        return (
          <li key={row.id} className="shrink-0 text-ui">
            <div className="flex min-h-8 items-center gap-2 touch:min-h-10">
              <span className="min-w-0 flex-1 truncate" title={title}>
                {title}
              </span>
              <RecipientMark row={row} />
              {onRemove !== null && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('send.remove', { title })}
                  onClick={(event) => {
                    focusNeighbour(event);
                    onRemove(row.id);
                  }}
                >
                  <XIcon aria-hidden />
                </Button>
              )}
            </div>
            {'refusal' in row && row.refusal !== null && (
              <p className="pb-1 text-caption wrap-break-word text-destructive">
                <RefusalReason cause={row.refusal.cause} />
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Before the first outcome — whether the conversation waits for the user; after it — the outcome. */
function RecipientMark({ row }: { row: Recipient | AnsweredRecipient }) {
  const t = useTranslations('shell.thread.send');
  if ('refusal' in row)
    return row.refusal === null ? (
      <StateBadge state="ok">{t('sent')}</StateBadge>
    ) : (
      <StateBadge state="failed">{t('notSent')}</StateBadge>
    );
  return row.state === 'waiting_for_you' ? (
    <AgentStatus
      variant="label"
      status="awaiting_confirmation"
      className="shrink-0"
    />
  ) : null;
}

/** The text the conversation's own message field would show, a deleted conversation, or the general reason. */
function RefusalReason({ cause }: { cause: unknown }): ReactNode {
  const t = useTranslations('shell.thread');
  const tErrors = useTranslations('errors');
  const own = describeLibraryError(tErrors, cause, { where: 'message' });
  if (own !== null) return own.text;
  return isApiRequestError(cause) &&
    cause.code === ThreadsErrorCodeSchema.enum.THREAD_NOT_FOUND
    ? t('deleted')
    : failedText(tErrors, 'send', cause);
}
