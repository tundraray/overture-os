'use client';

import { ChevronRightIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { ChatApi } from '@overture-os/client';
import type { HistoryEntry } from '@overture-os/contracts';

import { cn, useResource } from '../../lib';
import { useShellServices } from '../../lib/shell';

/** A message of the parent's history as the block shows it; `caption` is a `chat.caption` key. */
type InheritedMessage = {
  seq: number;
  side: 'sent' | 'answer';
  caption: 'assignment' | 'report' | null;
  text: string;
};

/**
 * The entries that read as messages: what was sent to the parent and what it answered. Tool calls,
 * events and model-only entries stay out, as in the feed.
 */
function toMessage(entry: HistoryEntry): InheritedMessage | null {
  switch (entry.kind) {
    case 'task':
      return {
        seq: entry.seq,
        side: 'sent',
        caption: 'assignment',
        text: entry.content.text,
      };
    case 'user_message':
    case 'agent_message':
      return {
        seq: entry.seq,
        side: 'sent',
        caption: null,
        text: entry.content.text,
      };
    case 'model_answer':
      return entry.content.text.trim() === ''
        ? null
        : {
            seq: entry.seq,
            side: 'answer',
            caption: null,
            text: entry.content.text,
          };
    case 'child_report':
      return {
        seq: entry.seq,
        side: 'answer',
        caption: 'report',
        text: entry.content.text ?? entry.content.description,
      };
    default:
      return null;
  }
}

/** Every page of the inherited history: a full page names where the next one starts. */
async function readInherited(
  api: Pick<ChatApi, 'getInherited'>,
  agentId: string,
): Promise<InheritedMessage[]> {
  const messages: InheritedMessage[] = [];
  let afterSeq: number | null = 0;

  while (afterSeq !== null) {
    const page = await api.getInherited(agentId, afterSeq);

    for (const entry of page.entries) {
      const message = toMessage(entry);
      if (message !== null) messages.push(message);
    }

    afterSeq = page.nextAfterSeq;
  }

  return messages;
}

/**
 * a fork's page opens with the parent's history before the fork, collapsed. The history is
 * read once, when the block appears, so its caption carries the count; a failed read leaves the block
 * collapsed with the caption without a count.
 */
export function InheritedHistory({ agentId }: { agentId: string }) {
  const { apiClient } = useShellServices();
  const t = useTranslations('formats');
  const tChat = useTranslations('chat.caption');
  const [open, setOpen] = useState(false);
  const panelId = useId();

  const read = useResource(
    () => readInherited(apiClient, agentId),
    agentId,
    'agents',
  );

  if (read.data === undefined) {
    return (
      <p
        data-slot="inherited-history"
        className="text-muted-foreground flex h-8 items-center gap-1 text-caption font-medium"
      >
        <ChevronRightIcon aria-hidden className="size-3.5" />
        {t('inheritedHistory')}
      </p>
    );
  }

  return (
    <div data-slot="inherited-history" className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="text-muted-foreground hover:text-foreground flex h-8 items-center gap-1 self-start rounded-md text-caption font-medium touch:h-10"
      >
        <ChevronRightIcon
          aria-hidden
          className={cn('size-3.5', open && 'rotate-90')}
        />
        {t('inheritedHistoryCount', { count: read.data.length })}
      </button>
      {open && (
        <ol
          id={panelId}
          className="border-border mt-2 flex flex-col gap-3 border-s ps-3 text-reading"
        >
          {read.data.map((message) => (
            <li
              key={message.seq}
              className={cn(
                'flex min-w-0 flex-col gap-1',
                message.side === 'sent' && 'items-end',
              )}
            >
              {message.caption !== null && (
                <span className="text-muted-foreground text-caption font-medium">
                  {tChat(message.caption)}
                </span>
              )}
              <p
                className={cn(
                  'text-foreground text-reading whitespace-pre-wrap wrap-break-word',
                  message.side === 'sent' &&
                    'ring-border-seam bg-surface-recessed max-w-[70%] rounded-2xl px-4 py-2.5 ring-1 ring-inset',
                )}
              >
                {message.text}
              </p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
