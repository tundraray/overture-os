'use client';

import { TriangleAlert } from 'lucide-react';
import { useTranslations } from 'use-intl';

import { spaceApi } from '@overture-os/client';

import { FormNote } from '../../form-feedback';
import { ItemAudienceDialog } from '../library/item-audience-dialog';

import type { OwnItem } from './item-actions';

/** Who can see a document, a file or a picture. */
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
    <ItemAudienceDialog
      item={{
        kind: item.kind,
        id: item.id,
        title: item.title,
        read: () => spaceApi.audience(item),
        save: (body) => spaceApi.saveAudience(item, body),
      }}
      note={
        <>
          <FormNote>{t(`itemConsequence.${item.noun}`)}</FormNote>
          <p className="text-foreground flex items-start gap-2 text-caption">
            <TriangleAlert
              aria-hidden
              className="text-warning mt-0.5 size-3.5 shrink-0"
            />
            {t(`systemData.${item.kind}`)}
          </p>
        </>
      }
      open={open}
      onOpenChange={onOpenChange}
    />
  );
}
