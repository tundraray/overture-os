'use client';

import { useEffect } from 'react';
import { BellIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import { ShellLink } from '@/components/shell-link';
import { buttonVariants } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { attentionTotal } from '@/features/notification-centre/notification-centre-store';
import { notificationsPath } from '@/lib/shell-route';
import { useShellServices } from '@/lib/shell/shell-services';
import type { TourStepName } from '@/lib/shell/tour-step';
import { cn } from '@/lib/utils';
import { RailBadge } from './rail-badge';

/** The number on the bell: the sum of the centre's counts; `null` until the first read answered (DC-5). */
export function useAttentionTotal(): number | null {
  return useStore(useShellServices().notificationCentre, (state) =>
    attentionTotal(state.counts),
  );
}

/** MC-11: the bell's accessible name, with its number while there is one. */
export function useBellName(total: number | null): string {
  const t = useTranslations('notificationCentre');
  if (total === null || total === 0) return t('title');
  return total > 99 ? t('bellOverLimit') : t('bellWithCount', { count: total });
}

/**
 * KD-4: mounted once in the shell, it keeps the notification centre current — the bell's number and the screen's rows
 * read and re-read by one store.
 */
export function NotificationCentreWatch() {
  const { notificationCentre } = useShellServices();
  useEffect(() => notificationCentre.follow(), [notificationCentre]);
  return null;
}

/** AP-08 below 768 px: the bell in the header before «New chat», 36 px under a finger, its name in a tooltip below. */
export function HeaderBell({ current }: { current: boolean }) {
  const t = useTranslations('notificationCentre');
  const total = useAttentionTotal();
  const name = useBellName(total);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ShellLink
            href={notificationsPath()}
            aria-label={name}
            aria-current={current ? 'page' : undefined}
            data-tour={'notifications' satisfies TourStepName}
            className={cn(
              buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
              'relative text-subtle-foreground hover:text-muted-foreground aria-[current=page]:bg-state-active aria-[current=page]:text-foreground touch:[&_svg]:size-5 md:hidden',
            )}
          />
        }
      >
        <BellIcon aria-hidden />
        {total !== null && total > 0 && (
          <RailBadge count={total} tone="neutral" />
        )}
      </TooltipTrigger>
      <TooltipContent side="bottom">{t('title')}</TooltipContent>
    </Tooltip>
  );
}
