'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { RecordSummary } from '@overture-os/contracts';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import {
  KindLine,
  MenuTrigger,
  ROW_CLASS,
  useOpenFromRow,
} from '@/features/library/library-row';
import { RECORD_KIND_ICON, RecordLabel } from '@/features/library/record-label';
import { appPath } from '@/lib/shell-route';
import { useAppOwnerActions } from './app-owner-actions';

const AppIcon = RECORD_KIND_ICON.app;

/**
 * One app of "My apps" (the library row's app variant): kind icon, label, description and the menu. The owner's menu
 * opens, refines in chat, shares and deletes; an app shared with the viewer only opens. Text written by other users
 * is rendered as text only.
 */
export function AppRow({
  record,
  showSource,
}: {
  record: RecordSummary;
  /** `false` in "Created by you": the source is plain from the group. */
  showSource: boolean;
}) {
  const router = useRouter();
  const t = useTranslations('apps');
  const tLibrary = useTranslations('library');
  const href = appPath(record.id);
  const openFromRow = useOpenFromRow(href);
  const actions = useAppOwnerActions({ record });

  return (
    <li onClick={openFromRow} className={ROW_CLASS}>
      <AppIcon
        aria-hidden
        className="text-muted-foreground mt-0.5 size-4 shrink-0"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <RecordLabel
          variant="row"
          summary={record}
          href={href}
          showSource={showSource}
        />
        <KindLine record={record} />
      </div>
      <DropdownMenu>
        <MenuTrigger name={record.name} />
        <DropdownMenuContent align="end" className="w-auto min-w-45">
          <DropdownMenuItem onClick={() => router.push(href)}>
            {tLibrary('open')}
          </DropdownMenuItem>
          {record.mine && (
            <>
              <DropdownMenuItem onClick={actions.refine}>
                {tLibrary('editor.header.refine')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={actions.share}>
                {t('share')}
              </DropdownMenuItem>
              {actions.remove !== null && (
                <DropdownMenuItem
                  variant="destructive"
                  onClick={actions.remove}
                >
                  {tLibrary('row.delete')}
                </DropdownMenuItem>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {record.mine && actions.dialogs}
    </li>
  );
}
