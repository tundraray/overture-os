'use client';

import { useTranslations } from 'use-intl';

import type { PresentBlock } from '@overture-os/contracts';

import { cn } from '../../../utils';

import { STATUS_TONE } from './presentation-tone';

type Timeline = Extract<PresentBlock, { kind: 'timeline' }>;

/** Phases in order down a rule: the period, the title, the status in words and the detail. */
export function PresentationTimeline({ timeline }: { timeline: Timeline }) {
  const t = useTranslations('chat.presentation');
  return (
    <ol className="border-border ml-1 border-l">
      {timeline.phases.map((item, i) => (
        <li key={i} className="relative pb-3 pl-4 last:pb-0">
          <span
            aria-hidden
            className={cn(
              'absolute top-1.5 -left-[4.5px] size-2 rounded-full bg-current',
              STATUS_TONE[item.status ?? 'pending'],
            )}
          />
          {item.when && (
            <p className="text-muted-foreground text-caption break-words">
              {item.when}
            </p>
          )}
          <p className="flex flex-wrap items-baseline gap-x-2 break-words">
            <span className="font-medium">{item.title}</span>
            {item.status && (
              <span className={cn('text-caption', STATUS_TONE[item.status])}>
                {t(`status.${item.status}`)}
              </span>
            )}
          </p>
          {item.detail && (
            <p className="text-muted-foreground text-caption break-words">
              {item.detail}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}
