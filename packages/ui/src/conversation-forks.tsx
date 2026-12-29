'use client';
import { GitBranchIcon } from 'lucide-react';
import type { ReactNode, ReactElement } from 'react';
import { useTranslations, useFormatter } from 'use-intl';
import type {
  ThreadSummary,
  ThreadForksResponse,
} from '@overture-os/contracts';
import { buttonVariants } from './button';
import { Tooltip, TooltipTrigger, TooltipContent } from './tooltip';
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from './dropdown-menu';
import { useResource, type ReadErrors, type Resource } from './use-resource';
import type { ChatApi } from '@overture-os/client';
import { formatListTime } from './formats';
import {
  OverviewWidget,
  OverviewList,
  RowLine,
  rowName,
  ROW_BUTTON,
  type WidgetItems,
} from './overview-widget';

const MENU_LINE = 'text-muted-foreground px-1.5 py-1 text-caption';

export function useConversationForks(
  threadId: string,
  count: number,
  read: ChatApi['getThreadForks'],
  errors?: ReadErrors,
) {
  return useResource(
    () => read(threadId),
    threadId + ':' + count,
    'conversation forks',
    errors,
  );
}

export function ForksMenu({
  count,
  children,
}: {
  count: number;
  children: ReactNode;
}) {
  const t = useTranslations('shell.forks');
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              className={buttonVariants({
                variant: 'ghost',
                size: 'sm',
                className: 'shrink-0 tabular-nums',
              })}
              aria-label={t('label', { count })}
            >
              <GitBranchIcon aria-hidden />
              {count}
            </DropdownMenuTrigger>
          }
        />
        <TooltipContent side="bottom">{t('tooltip', { count })}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-auto min-w-56">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ForksMenuItems({
  forks,
  link,
}: {
  forks: Resource<ThreadForksResponse>;
  link: (fork: ThreadSummary) => ReactElement;
}) {
  const t = useTranslations('shell.forks');
  const tThread = useTranslations('shell.thread');
  const format = useFormatter();
  if (forks.status === 'loading')
    return <p className={MENU_LINE}>{t('loading')}</p>;
  if (forks.status === 'error')
    return (
      <>
        <p className={MENU_LINE}>{t('loadFailed')}</p>
        <DropdownMenuItem closeOnClick={false} onClick={forks.reload}>
          {t('retry')}
        </DropdownMenuItem>
      </>
    );
  return forks.data?.threads.map((fork) => (
    <DropdownMenuItem
      key={fork.id}
      render={link(fork)}
      className="flex-col items-start gap-0"
    >
      <span>{fork.title ?? tThread('untitled')}</span>
      <span className="text-muted-foreground text-caption">
        {format.dateTime(new Date(fork.createdAt), 'dayTime')}
      </span>
    </DropdownMenuItem>
  ));
}

/** The forks newest first; a row opens the fork in the centre, closing the shelf below 1024 px first. */
export function ForksOverview({
  widget,
  renderLink,
}: {
  widget: WidgetItems<ThreadSummary>;
  renderLink: (
    fork: ThreadSummary,
    props: { className: string; 'aria-label': string; children: ReactNode },
  ) => ReactNode;
}) {
  const t = useTranslations('shell.panel.overview');
  const tThread = useTranslations('shell.thread');
  const format = useFormatter();
  return (
    <OverviewWidget
      Icon={GitBranchIcon}
      heading={t('forks')}
      widget={widget}
      count={(forks) => String(forks.length)}
    >
      {(forks) => (
        <OverviewList items={forks} keyOf={(fork) => fork.id}>
          {(fork) => {
            const title = fork.title ?? tThread('untitled');
            const at = formatListTime(format, fork.createdAt);
            return renderLink(fork, {
              className: ROW_BUTTON,
              'aria-label': rowName(title, at),
              children: (
                <RowLine
                  icon={
                    <GitBranchIcon
                      aria-hidden
                      className="text-muted-foreground size-3.5"
                    />
                  }
                  text={title}
                  aside={at}
                />
              ),
            });
          }}
        </OverviewList>
      )}
    </OverviewWidget>
  );
}
