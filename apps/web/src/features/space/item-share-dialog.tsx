'use client';

import { useMemo } from 'react';
import { TriangleAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import type { ItemAudience } from '@overture-os/contracts';
import { FormNote } from '@/components/admin-form';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { describeLibraryError } from '@/features/library/library-errors';
import {
  AudienceForm,
  holdersText,
  LoadFailed,
  orderedHolders,
  RowSkeletons,
  SHARE_DIALOG,
  type Holder,
} from '@/features/library/share-dialog';
import { useResource } from '@/hooks/use-resource';
import type { LibraryTranslator } from '@/i18n/catalog';
import type { Locale } from '@/i18n/pick-locale';
import { describeApiError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { useShellServices } from '@/lib/shell/shell-services';
import type { OwnItem } from './item-actions';
import { spaceApi } from './space-api';

const holdersOf = (
  t: LibraryTranslator,
  locale: Locale,
  { everyone, roles, users }: ItemAudience,
): Holder[] =>
  orderedHolders(t, locale, {
    everyone: everyone === null ? null : { level: everyone },
    roles,
    users,
  });

/** Who can see a document, a file or a picture; each holder of a document has a level. */
export function ItemShareDialog({
  item,
  open,
  onOpenChange,
}: {
  item: OwnItem;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('library.share');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="wide" className={SHARE_DIALOG}>
        <DialogHeader>
          <DialogTitle>{t('title', { name: item.title })}</DialogTitle>
        </DialogHeader>
        <ItemAudienceForm item={item} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** Mounts with the open dialog, so the holders are read on every open. */
function ItemAudienceForm({
  item,
  onDone,
}: {
  item: OwnItem;
  onDone: () => void;
}) {
  const t = useTranslations('library.share');
  const audience = useResource(
    () => spaceApi.audience(item),
    `${item.kind}:${item.id}`,
    'space',
  );
  if (audience.data !== undefined)
    return <LoadedForm item={item} audience={audience.data} onDone={onDone} />;
  return audience.status === 'error' ? (
    <LoadFailed text={t('failed')} onRetry={audience.reload} />
  ) : (
    <RowSkeletons />
  );
}

function LoadedForm({
  item,
  audience,
  onDone,
}: {
  item: OwnItem;
  audience: ItemAudience;
  onDone: () => void;
}) {
  const t = useTranslations('library');
  const tErrors = useTranslations('errors');
  const locale = useLocale();
  const { currentUser } = useShellServices();
  const admin = useStore(currentUser, (state) => state.user?.isAdmin === true);
  const { noun } = item;
  const saved = useMemo(
    () => holdersOf(t, locale, audience),
    [t, locale, audience],
  );

  async function save(chosen: readonly Holder[]): Promise<void> {
    const levelsOf = (kind: Holder['kind']) =>
      chosen
        .filter((holder) => holder.kind === kind)
        .map(({ id, level = 'view' }) => ({ id, level }));
    const answer = await spaceApi.saveAudience(item, {
      everyone: levelsOf('everyone')[0]?.level ?? null,
      roles: levelsOf('role'),
      users: levelsOf('user'),
    });
    logger.info('space: item shared', {
      item: item.kind,
      id: item.id,
      holders: chosen.length,
    });
    const holders = holdersText(t, holdersOf(t, locale, answer));
    toast.success(
      holders === null ? t('share.nowOnlyYou') : t('share.nowSee', { holders }),
    );
    onDone();
  }

  return (
    <AudienceForm
      admin={admin}
      saved={saved}
      withLevels={item.kind === 'document'}
      emptyText={t('share.emptyOwn')}
      note={
        <DialogDescription render={<div />} className="flex flex-col gap-2">
          <FormNote>{t(`share.itemConsequence.${noun}`)}</FormNote>
          <p className="text-foreground flex items-start gap-2 text-caption">
            <TriangleAlert
              aria-hidden
              className="text-warning mt-0.5 size-3.5 shrink-0"
            />
            {t(
              item.kind === 'document'
                ? 'share.systemData.document'
                : 'share.systemData.file',
            )}
          </p>
        </DialogDescription>
      }
      onSave={save}
      refusalText={(cause) => {
        logger.warn('space: item not shared', {
          item: item.kind,
          id: item.id,
          ...describeApiError(cause),
        });
        return describeLibraryError(tErrors, cause, { where: 'share' }).text;
      }}
    />
  );
}
