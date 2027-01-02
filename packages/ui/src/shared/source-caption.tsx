'use client';

import { ClockIcon } from 'lucide-react';
import type { FC, ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import type { Language } from '@overture-os/contracts';

import { agentDescription, cn } from '../lib';

import { ShellLink } from './shell-link';

/**
 * The caption above a message or an answer. On a conversation the task is the first message with no caption, a user's
 * message never has one; a message the user did not write names its source, and in a sub-agent's chat the answer that
 * ended a turn is "Report".
 */
export function sourceCaption(
  t: ReturnType<typeof useTranslations<'chat'>>,
  locale: Language,
  custom: Record<string, unknown>,
  inAgentChat: boolean,
): string | null {
  switch (custom['kind']) {
    case 'task':
      return inAgentChat ? t('caption.assignment') : null;
    case 'parent': {
      if (custom['fromConversation'] === true) return t('caption.fromChat');

      const sender = custom['senderDescription'];
      // The feed knows the sender's description only for an agent's parent; there is no other wording.
      return typeof sender === 'string'
        ? t('caption.fromAgent', {
            sender: agentDescription(
              { description: sender, origin: null },
              locale,
            ),
          })
        : t('caption.fromAgentUnnamed');
    }
    case 'answer':
      return custom['report'] === true ? t('caption.report') : null;
    default:
      return null;
  }
}

/** A link in the words of a caption. */
export const CAPTION_LINK =
  'hover:text-foreground underline underline-offset-2';

export const SourceCaption: FC<{ text: ReactNode; className?: string }> = ({
  text,
  className,
}) => (
  <p
    data-slot="aui_message-source"
    className={cn('text-muted-foreground text-caption font-medium', className)}
  >
    {text}
  </p>
);

/**
 * "From task “{title}”" with the clock, above a message the task sent at its time; `href` — the task's address, null for
 * an activity of the assistant, which is named as such.
 */
export const TaskCaption: FC<{ title: string; href: string | null }> = ({
  title,
  href,
}) => {
  const t = useTranslations('chat');
  return (
    <p
      data-slot="aui_message-source"
      className="text-muted-foreground flex items-center gap-1 text-caption font-medium"
    >
      <ClockIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 wrap-break-word">
        {href === null
          ? t('caption.activity', { title })
          : t.rich('caption.task', {
              title,
              link: (chunks) => (
                <ShellLink href={href} className={CAPTION_LINK}>
                  {chunks}
                </ShellLink>
              ),
            })}
      </span>
    </p>
  );
};
