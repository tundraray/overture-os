'use client';

import { ClockIcon } from 'lucide-react';
import type { FC, ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import {
  schedulePath,
  type Language,
  type ScheduleMark,
} from '@overture-os/contracts';

import { agentDescription } from './builtin-name';
import { cn } from './utils';

/**
 * MC-9, MC-10 (the task captions — custom-agents MC-21): the caption above a message or an answer. On a conversation the task is the first
 * message with no caption, a user's message never has one; a message the user did not write
 * names its source, and in a sub-agent's chat the answer that ended a turn is "Report" (AV-04).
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
      // The feed knows the sender's description only for an agent's parent; MC-10 has no other wording.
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

/** SH-07: "On the schedule “{name}”" with the clock, the name a link to the schedule; "· manual run" for "Run now". */
export const ScheduleCaption: FC<{
  mark: ScheduleMark;
  link: (props: {
    href: string;
    className: string;
    children: ReactNode;
  }) => ReactNode;
}> = ({ mark, link }) => {
  const t = useTranslations('chat');
  return (
    <p
      data-slot="aui_message-source"
      className="text-muted-foreground flex items-center gap-1 text-caption font-medium"
    >
      <ClockIcon aria-hidden className="size-3.5 shrink-0" />
      <span>
        {t.rich(mark.manual ? 'caption.scheduleManual' : 'caption.schedule', {
          name: mark.name,
          link: (children) =>
            link({
              href: schedulePath(mark.scheduleId),
              className: 'hover:text-foreground underline underline-offset-2',
              children,
            }),
        })}
      </span>
    </p>
  );
};
