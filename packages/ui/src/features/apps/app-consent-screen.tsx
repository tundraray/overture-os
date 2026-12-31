'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'use-intl';

import { appsApi, describeApiError } from '@overture-os/client';

import { useLogger } from '../../app-platform';
import { ApprovalButton } from '../../approval-card';
import { ErrorLine } from '../../card-parts';
import { RECORD_KIND_ICON } from '../../composer-records';
import { useShellServices } from '../../lib/shell/shell-services';
import { RecordSource } from '../library/record-label';

import type { AppRecord } from './app-read';

const AppIcon = RECORD_KIND_ICON.app;

/** Below 768 px the buttons stand in a full-width column, 40 px high. */
const NARROW_BUTTON = 'max-md:h-10';

/**
 * The consent screen in place of a colleague's app's blocks: what the app will do under the viewer's rights, for the
 * open version. «Confirm» saves the consent; «Decline» calls and keeps nothing, and the screen stays until the app is
 * opened again. It takes no focus when it opens.
 */
export function AppConsentScreen({
  record,
  onGiven,
}: {
  record: AppRecord;
  onGiven: () => void;
}) {
  const t = useTranslations('apps.consent');
  const { announcer } = useShellServices();
  const logger = useLogger();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [declined, setDeclined] = useState(false);
  const confirmRef = useRef<HTMLButtonElement | null>(null);

  const confirm = async (): Promise<void> => {
    if (saving) return;

    setSaving(true);
    setFailed(false);

    try {
      await appsApi.consent(record.id, record.version);
    } catch (error) {
      const { status, code } = describeApiError(error);
      const fields = { appId: record.id, status, code };
      // A version changed meanwhile (409) or a closed app is a refusal; anything else is a failure.
      if (status !== undefined && status < 500) {
        logger.warn('apps: consent refused', fields);
      } else {
        logger.error('apps: consent not saved', { ...fields, error });
      }

      setFailed(true);
      setSaving(false);
      return;
    }

    onGiven();
  };

  const decline = (): void => {
    setFailed(false);
    setDeclined(true);
    announcer.getState().announce('apps.consent.declined');
    confirmRef.current?.focus();
  };

  return (
    <div className="flex max-w-120 flex-col gap-3 pt-8 pb-4">
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-heading flex min-w-0 items-start gap-2 font-semibold break-words">
          <AppIcon
            aria-hidden
            className="text-muted-foreground mt-0.5 size-5 shrink-0"
          />
          <span className="min-w-0">{record.name}</span>
        </h2>
        <RecordSource summary={record} />
      </div>
      <p className="text-foreground text-ui">{t('lead')}</p>
      <ul className="text-foreground marker:text-muted-foreground flex list-disc flex-col gap-1 ps-5 text-ui">
        <li>{t('readSystems')}</li>
        <li>{t('runFunctions')}</li>
        <li>{t('writeStore')}</li>
      </ul>
      <p className="text-muted-foreground text-caption">
        {t('note', { version: record.version })}
      </p>
      <div className="mt-1 flex flex-col gap-2">
        {failed && <ErrorLine>{t('failed')}</ErrorLine>}
        {declined && !failed && (
          <p className="text-muted-foreground text-ui">{t('declined')}</p>
        )}
        <div className="flex flex-wrap items-center gap-2 max-md:flex-col max-md:items-stretch">
          <ApprovalButton
            label={t('confirm')}
            variant="default"
            pressed={saving}
            busy={saving}
            onClick={() => void confirm()}
            buttonRef={(element) => {
              confirmRef.current = element;
            }}
            className={NARROW_BUTTON}
          />
          {!declined && (
            <ApprovalButton
              label={t('decline')}
              variant="outline"
              pressed={false}
              busy={saving}
              onClick={decline}
              className={NARROW_BUTTON}
            />
          )}
        </div>
      </div>
    </div>
  );
}
