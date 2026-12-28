'use client';
import { useSyncExternalStore, type ReactElement } from 'react';
import { useTranslations } from 'use-intl';
import { BellIcon } from 'lucide-react';
import {
  attentionTotal,
  type NotificationCentreStore,
} from '@overture-os/client';
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip';
import { buttonVariants } from './button';
import { RAIL_BUTTON } from './sidebar';
import { RailBadge } from './rail-badge';
import { cn } from './utils';

export function NotificationBell({
  store,
  variant,
  current,
  onOpen,
  render,
}: {
  store: NotificationCentreStore;
  variant: 'header' | 'rail';
  current: boolean;
  onOpen?: () => void;
  render?: ReactElement;
}) {
  const t = useTranslations('notificationCentre');
  const counts = useSyncExternalStore(
    store.subscribe,
    () => store.getState().counts,
    () => store.getInitialState().counts,
  );
  const total = attentionTotal(counts) ?? 0;
  let name = t('title');
  if (total > 0)
    name =
      total > 99 ? t('bellOverLimit') : t('bellWithCount', { count: total });
  const rail = variant === 'rail';
  return (
    <Tooltip>
      <TooltipTrigger
        render={render ?? <button type="button" />}
        delay={rail ? 300 : undefined}
        onClick={onOpen}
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
