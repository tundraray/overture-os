'use client';

import { useMemo, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'use-intl';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import {
  LanguageSchema,
  type ItemAudience,
  type ItemAudienceBody,
  type Language,
} from '@overture-os/contracts';
import { describeApiError } from '@overture-os/client';
import { useLogger } from '../../app-platform';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  FULL_SCREEN_DIALOG,
} from '../../dialog';
import { useShellServices } from '../../lib/shell/shell-services';
import { useReadErrors } from '../../read-errors';
import type { LibraryTranslator } from '../../translators';
import { useResource } from '../../use-resource';
import { describeLibraryError } from './library-errors';
import {
  AudienceForm,
  holdersText,
  LoadFailed,
  orderedHolders,
  RowSkeletons,
  type Holder,
} from './share-dialog';

/** What the owner opens to colleagues, and how its holders are read and saved. */
export type AudienceItem = {
  kind: 'document' | 'file' | 'project';
  id: string;
  title: string;
  read: () => Promise<ItemAudience>;
  save: (body: ItemAudienceBody) => Promise<ItemAudience>;
};

type AudienceFormProps = {
  item: AudienceItem;
  /** What the holders get. */
  note: ReactNode;
  onDone: () => void;
};

/** Only a document's holders have levels. */
const hasLevels = (item: AudienceItem): boolean => item.kind === 'document';

const holdersOf = (
  t: LibraryTranslator,
  locale: Language,
  { everyone, roles, users }: ItemAudience,
  withLevels: boolean,
): Holder[] => {
  const holders = orderedHolders(t, locale, {
    everyone: everyone === null ? null : { level: everyone },
    roles,
    users,
  });
  return withLevels
    ? holders
    : holders.map(({ kind, id, name }) => ({ kind, id, name }));
};

/** Who can see a document, a file, a picture or a project. */
export function ItemAudienceDialog({
  item,
  note,
  open,
  onOpenChange,
}: Omit<AudienceFormProps, 'onDone'> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('library.share');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="wide" className={FULL_SCREEN_DIALOG}>
        <DialogHeader>
          <DialogTitle>{t('title', { name: item.title })}</DialogTitle>
        </DialogHeader>
        <ItemAudienceForm
          item={item}
          note={note}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Mounts with the open dialog, so the holders are read on every open. */
function ItemAudienceForm(props: AudienceFormProps) {
  const t = useTranslations('library.share');
  const { item } = props;
  const audience = useResource(
    item.read,
    `${item.kind}:${item.id}`,
    'audience',
    useReadErrors(),
  );
  if (audience.data !== undefined)
    return <LoadedForm {...props} audience={audience.data} />;
  return audience.status === 'error' ? (
    <LoadFailed text={t('failed')} onRetry={audience.reload} />
  ) : (
    <RowSkeletons />
  );
}

function LoadedForm({
  item,
  audience,
  note,
  onDone,
}: AudienceFormProps & { audience: ItemAudience }) {
  const t = useTranslations('library');
  const tErrors = useTranslations('errors');
  const locale = LanguageSchema.parse(useLocale());
  const logger = useLogger();
  const { currentUser } = useShellServices();
  const admin = useStore(currentUser, (state) => state.user?.isAdmin === true);
  const withLevels = hasLevels(item);
  const saved = useMemo(
    () => holdersOf(t, locale, audience, withLevels),
    [t, locale, audience, withLevels],
  );

  async function save(chosen: readonly Holder[]): Promise<void> {
    const levelsOf = (kind: Holder['kind']) =>
      chosen
        .filter((holder) => holder.kind === kind)
        .map(({ id, level = 'view' }) => ({ id, level }));
    const answer = await item.save({
      everyone: levelsOf('everyone')[0]?.level ?? null,
      roles: levelsOf('role'),
      users: levelsOf('user'),
    });
    logger.info('audience: saved', {
      item: item.kind,
      id: item.id,
      holders: chosen.length,
    });
    const holders = holdersText(t, holdersOf(t, locale, answer, withLevels));
    toast.success(
      holders === null ? t('share.nowOnlyYou') : t('share.nowSee', { holders }),
    );
    onDone();
  }

  return (
    <AudienceForm
      admin={admin}
      saved={saved}
      withLevels={withLevels}
      emptyText={t('share.emptyOwn')}
      note={
        <DialogDescription render={<div />} className="flex flex-col gap-2">
          {note}
        </DialogDescription>
      }
      onSave={save}
      refusalText={(cause) => {
        logger.warn('audience: not saved', {
          item: item.kind,
          id: item.id,
          ...describeApiError(cause),
        });
        return describeLibraryError(tErrors, cause, { where: 'share' }).text;
      }}
    />
  );
}
