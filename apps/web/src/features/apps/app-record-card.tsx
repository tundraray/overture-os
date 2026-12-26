'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { RecordSummary } from '@overture-os/contracts';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { MenuTrigger, RecordCard } from '@/features/library/record-card';
import { appPath } from '@/lib/shell-route';
import { useAppOwnerActions } from './app-owner-actions';

/**
 * One app of "My apps": the record card with the app's menu. The owner's menu opens, refines in chat, shares and
 * deletes; an app shared with the viewer only opens.
 */
export function AppRecordCard({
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
  const actions = useAppOwnerActions({ record });

  return (
    <RecordCard
      record={record}
      href={href}
      showSource={showSource}
      menu={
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
      }
    >
      {record.mine && actions.dialogs}
    </RecordCard>
  );
}
