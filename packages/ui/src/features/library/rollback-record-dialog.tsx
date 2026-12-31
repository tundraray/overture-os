'use client';

import type { RefObject } from 'react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'use-intl';

import { libraryApi } from '@overture-os/client';
import { LanguageSchema, type RecordSummary } from '@overture-os/contracts';

import { builtinName } from '../../builtin-name';
import { ConfirmDialog } from '../../confirm-dialog';
import { FormError } from '../../form-feedback';
import { useShellServices } from '../../lib/shell/shell-services';

import { describeLibraryError } from './library-errors';
import { useRecordAction } from './record-action';

/**
 * Confirms returning a plugin or an app from its active version to `toVersion`. One request with the version on the
 * page; a success shows the notice. Whatever the outcome, `libraryIndex` is re-read: a refusal stays in the dialog,
 * and after a version conflict the page gives the dialog the version that is now the previous one.
 */
export function RollbackRecordDialog({
  record,
  toVersion,
  body,
  open,
  onOpenChange,
  returnFocus,
  onRolledBack,
  onSettled,
}: {
  record: Pick<
    RecordSummary,
    'id' | 'kind' | 'name' | 'builtinKey' | 'plugin' | 'version' | 'mine'
  >;
  toVersion: number;
  /** What the rollback changes and what stays. */
  body: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The element that gets focus back when the control that opened the dialog is gone. */
  returnFocus?: RefObject<HTMLElement | null>;
  /** The record is back at `version`. */
  onRolledBack?: (version: number) => void;
  /** The request ended, with a success or a refusal. */
  onSettled?: () => void;
}) {
  const recordAction = useRecordAction();
  const t = useTranslations('library.pluginPage');
  const tErrors = useTranslations('errors');
  const locale = LanguageSchema.parse(useLocale());
  const { libraryIndex } = useShellServices();

  async function rollback(): Promise<void> {
    try {
      const { version } = await recordAction(
        {
          recordId: record.id,
          kind: record.kind,
          action: 'rollback',
          version: record.version,
        },
        () => libraryApi.rollback(record.id, record.version),
      );

      onRolledBack?.(version);
      toast.success(t('rolledBack', { version }));
    } finally {
      void libraryIndex.refresh();
      onSettled?.();
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('rollbackTitle', {
        name: builtinName(record, locale),
        version: toVersion,
      })}
      body={body}
      confirmLabel={t('rollbackConfirm')}
      confirmVariant="default"
      onConfirm={rollback}
      // `recordAction` has logged the refusal.
      renderError={(cause) => (
        <FormError>
          {
            describeLibraryError(tErrors, cause, {
              where: 'plugin_release',
              admin: !record.mine,
            }).text
          }
        </FormError>
      )}
      returnFocus={returnFocus}
    />
  );
}
