'use client';

import type { ReactNode, RefObject } from 'react';
import { useRouter } from 'next/navigation';
import {
  DownloadIcon,
  MessagesSquareIcon,
  UserPlusIcon,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { MenuTrigger } from '@/features/library/record-card';
import { threadPath } from '@/lib/shell-route';
import { leaveThenGo } from '@/lib/shell/leave-guard';
import { useShellServices } from '@/lib/shell/shell-services';
import { useOwnerActions, type OwnItem } from './item-actions';

type Action = { label: string; run: () => void };
type IconAction = Action & { Icon: LucideIcon };

type Common = {
  /** What «⋯» holds besides, first in it. */
  menu?: readonly Action[];
  menuRef?: RefObject<HTMLButtonElement | null>;
  onDownload: () => void;
};

/** The header of another's item: «Download», and the rest in «⋯». */
export function ItemHeaderActions({
  title,
  menu = [],
  menuRef,
  onDownload,
}: Common & { title: string }) {
  const t = useTranslations('space.menu');
  const download = {
    label: t('download'),
    Icon: DownloadIcon,
    run: onDownload,
  };
  if (menu.length === 0)
    return (
      <Button variant="outline" size="sm" onClick={download.run}>
        {download.label}
      </Button>
    );
  return (
    <HeaderActions
      title={title}
      inSight={[download]}
      menu={menu}
      menuRef={menuRef}
    />
  );
}

/** The header of the viewer's own item: «Go to conversation» while there is one, «Share», and the rest in «⋯». */
export function OwnerHeaderActions({
  item,
  threadId,
  menu = [],
  menuRef,
  onDownload,
  onDeleted,
}: Common & {
  item: OwnItem;
  /** `null` — the conversation is deleted. */
  threadId: string | null;
  onDeleted: () => void;
}) {
  const t = useTranslations('space.menu');
  const router = useRouter();
  const { leaveGuard } = useShellServices();
  const { share, remove, dialogs } = useOwnerActions(item, onDeleted);
  return (
    <>
      <HeaderActions
        title={item.title}
        inSight={[
          ...(threadId === null
            ? []
            : [
                {
                  label: t('toConversation'),
                  Icon: MessagesSquareIcon,
                  run: () =>
                    leaveThenGo(leaveGuard, () =>
                      router.push(threadPath(threadId)),
                    ),
                },
              ]),
          { label: t('share'), Icon: UserPlusIcon, run: share },
        ]}
        menu={[...menu, { label: t('download'), run: onDownload }]}
        menuRef={menuRef}
      >
        <DropdownMenuItem variant="destructive" onClick={remove}>
          {t('delete')}
        </DropdownMenuItem>
      </HeaderActions>
      {dialogs}
    </>
  );
}

/** Buttons in sight and «⋯»; in a narrow header the buttons are icons, below 768 px they stand in «⋯» too. */
function HeaderActions({
  title,
  inSight,
  menu,
  menuRef,
  children,
}: {
  title: string;
  inSight: readonly IconAction[];
  menu: readonly Action[];
  menuRef?: RefObject<HTMLButtonElement | null>;
  children?: ReactNode;
}) {
  return (
    <>
      <div className="hidden items-center gap-2 md:flex">
        {inSight.map(({ label, Icon, run }) => (
          <Button
            key={label}
            variant="outline"
            size="sm"
            title={label}
            onClick={run}
          >
            <Icon aria-hidden className="@2xl/header:hidden" />
            <span className="@max-2xl/header:sr-only">{label}</span>
          </Button>
        ))}
      </div>
      <DropdownMenu>
        <MenuTrigger ref={menuRef} name={title} />
        <DropdownMenuContent align="end" className="w-auto min-w-45">
          {inSight.map(({ label, run }) => (
            <DropdownMenuItem key={label} className="md:hidden" onClick={run}>
              {label}
            </DropdownMenuItem>
          ))}
          {menu.map(({ label, run }) => (
            <DropdownMenuItem key={label} onClick={run}>
              {label}
            </DropdownMenuItem>
          ))}
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
