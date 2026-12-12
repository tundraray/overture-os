'use client';

import type { ConversationState } from '@overture-os/contracts';
import { useFormatter, useTranslations } from 'next-intl';
import { ConversationStateGlyph } from '@/components/agent-status';
import { ShellLink } from '@/components/shell-link';
import { formatListTime } from '@/i18n/formats';
import { threadPath } from '@/lib/shell-route';

/** Holds the conversation id on a row's link: the screen moves focus by it when a row leaves. */
export const ATTENTION_ROW_ATTRIBUTE = 'data-attention-row';

export type AttentionRowProps = {
  threadId: string;
  title: string | null;
  state: ConversationState;
  /** When the event that gave the state happened. */
  stateAt: string;
  now: Date;
  onFocus: () => void;
};

/**
 * AP-10 (attention-push KD-6): a conversation of the notification centre — its title, the time of its last event and
 * its state mark, as a link to the conversation; no menu, no rename, no drag, no selection. 28 px, 40 px below 768 px.
 */
export function AttentionRow({
  threadId,
  title,
  state,
  stateAt,
  now,
  onFocus,
}: AttentionRowProps) {
  const t = useTranslations('notificationCentre');
  const tThread = useTranslations('shell.thread');
  const format = useFormatter();
  const label = title ?? tThread('untitled');
  const time = formatListTime(format, stateAt, now);
  const linkProps = { [ATTENTION_ROW_ATTRIBUTE]: threadId };

  return (
    <li>
      <ShellLink
        {...linkProps}
        href={threadPath(threadId)}
        aria-label={t('rowName', {
          title: label,
          stateMark: tThread(`stateMark.${state}`),
          time,
        })}
        title={label}
        onFocus={onFocus}
        className="focus-inset flex h-7 min-w-0 items-center gap-3 rounded-md px-2 text-ui text-foreground hover:bg-state-hover active:bg-state-active max-md:h-10"
      >
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
          {time}
        </span>
        <span className="flex w-4 shrink-0 justify-center">
          <ConversationStateGlyph
            state={state}
            label={tThread(`state.${state}`)}
          />
        </span>
      </ShellLink>
    </li>
  );
}
