'use client';
import { useEffect } from 'react';
import { useTranslations } from 'use-intl';
import { BellIcon } from 'lucide-react';
import { useStore } from 'zustand';
import { attentionTotal, notificationsPath } from '@overture-os/client';
import { ShellLink } from '../../shell-link';
import { useShellServices } from '../../lib/shell/shell-services';
import type { TourStepName } from '../../lib/shell/tour-step';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../tooltip';
import { buttonVariants } from '../../button';
import { RAIL_BUTTON } from '../../sidebar';
import { RailBadge } from '../../rail-badge';
import { cn } from '../../utils';

/**
 * KD-4: mounted once in the shell, it keeps the notification centre current — the bell's number and the screen's rows
 * read and re-read by one store.
 */
export function NotificationCentreWatch() {
  const { notificationCentre } = useShellServices();
  useEffect(() => notificationCentre.follow(), [notificationCentre]);
  return null;
}

export function NotificationBell({
  variant,
  current,
}: {
  variant: 'header' | 'rail';
  current: boolean;
}) {
  const { notificationCentre } = useShellServices();
  const t = useTranslations('notificationCentre');
  const counts = useStore(notificationCentre, (state) => state.counts);
  const total = attentionTotal(counts) ?? 0;
  let name = t('title');
  if (total > 0)
    name =
      total > 99 ? t('bellOverLimit') : t('bellWithCount', { count: total });
  const rail = variant === 'rail';
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ShellLink
            href={notificationsPath()}
            data-tour={'notifications' satisfies TourStepName}
          />
        }
        delay={rail ? 300 : undefined}
        aria-label={name}
        aria-current={current ? 'page' : undefined}
        className={
          rail
            ? cn(RAIL_BUTTON, 'max-md:hidden')
            : cn(
                buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
                'relative text-subtle-foreground hover:text-muted-foreground aria-[current=page]:bg-state-active aria-[current=page]:text-foreground touch:[&_svg]:size-5 md:hidden',
              )
        }
      >
        <BellIcon aria-hidden />
        {total > 0 && <RailBadge count={total} />}
      </TooltipTrigger>
      <TooltipContent
        side={rail ? 'right' : 'bottom'}
        sideOffset={rail ? 8 : undefined}
      >
        {t('title')}
      </TooltipContent>
    </Tooltip>
  );
}
