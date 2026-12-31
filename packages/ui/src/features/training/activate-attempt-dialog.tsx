'use client';

import { useFormatter, useTranslations } from 'use-intl';

import type { TrainingView } from '@overture-os/contracts';

import { FormWarning } from '../../admin-form';
import { ConfirmDialog } from '../../confirm-dialog';
import { FormError } from '../../form-feedback';
import { describeLibraryError } from '../library/library-errors';

import type { RoundSummary } from './round-summary';
import { failureText } from './round-text';
import { useQuality } from './training-parts';

/**
 * The activation dialog of an attempt: its version against the active one, then a warning when it failed the check
 * and the skills it writes anew, which become the starter's personal skills.
 */
export function ActivateAttemptDialog({
  view,
  summary,
  attempt,
  open,
  onOpenChange,
  onConfirm,
}: {
  view: TrainingView;
  summary: RoundSummary;
  attempt: TrainingView['attempts'][number];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void>;
}) {
  const t = useTranslations('library.training');
  const tAttempt = useTranslations('library.attempt');
  const tErrors = useTranslations('errors');
  const format = useFormatter();
  const quality = useQuality();

  const check = summary.attempts.find(
    ({ number }) => number === attempt.number,
  )?.check;

  const failed =
    check?.kind === 'critical_error' ||
    check?.kind === 'below_threshold' ||
    check?.kind === 'below_base' ||
    check?.kind === 'low_coverage'
      ? failureText(tAttempt, check, {
          quality,
          baseVersion: view.baseVersion,
        })
      : null;

  const newSkills = attempt.texts.skills
    .filter((skill) => skill.draft === 'new')
    .map(({ name }) => t('skillName', { name }));

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('activateTitle', { number: attempt.number })}
      body={t('activateBody', {
        version: attempt.version,
        base: view.activeVersion,
      })}
      confirmLabel={t('activate')}
      confirmVariant="default"
      onConfirm={onConfirm}
      renderError={(cause) => (
        <FormError>
          {describeLibraryError(tErrors, cause, { where: 'activate' }).text}
        </FormError>
      )}
    >
      {failed === null && newSkills.length === 0 ? undefined : (
        <>
          {failed !== null && (
            <FormWarning>
              {t('activateFailedCheck', { reason: failed })}
            </FormWarning>
          )}
          {newSkills.length > 0 && (
            <p className="text-foreground">
              {t('activateNewSkills', {
                count: newSkills.length,
                names: format.list(newSkills),
              })}
            </p>
          )}
        </>
      )}
    </ConfirmDialog>
  );
}
