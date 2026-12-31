'use client';

import { useTranslations } from 'use-intl';

import { isApiRequestError, type ApiRequestError } from '@overture-os/client';
import {
  ForkRefusalReasonSchema,
  ThreadsErrorCodeSchema,
} from '@overture-os/contracts';

import { firstMessageRefusal } from './reply-failure';

export function useThreadTransferErrors() {
  const t = useTranslations('shell');
  const errors = useTranslations('errors');

  /** The text of the server's refusal or of the check of the file's size before sending; `null` — of any other. */
  function importRefusal(
    refusal: Pick<
      ApiRequestError,
      'code' | 'reason' | 'model' | 'limitMb' | 'fileName'
    >,
  ): string | null {
    const { code, limitMb, fileName } = refusal;
    if (code === ThreadsErrorCodeSchema.enum.START_REFUSED) {
      return firstMessageRefusal(errors, refusal) ?? t('import.startRefused');
    }
    if (code === 'IMPORT_INVALID') return t('import.invalid');
    if (code === 'FILE_TOO_LARGE' && limitMb !== undefined) {
      return t('import.tooLarge', { limit: limitMb });
    }
    if (
      code === 'IMPORT_FILE_TOO_LARGE' &&
      limitMb !== undefined &&
      fileName !== undefined
    ) {
      return t('import.fileTooLarge', { name: fileName, limit: limitMb });
    }

    return null;
  }

  function exportFailure(error: unknown) {
    return isApiRequestError(error) &&
      error.code === 'EXPORT_TOO_LARGE' &&
      error.limitMb !== undefined
      ? t('export.tooLarge', { limit: error.limitMb })
      : t('export.failed');
  }

  function forkFailure(error: unknown) {
    if (
      isApiRequestError(error) &&
      error.code === ThreadsErrorCodeSchema.enum.FORK_REFUSED
    ) {
      const reason = ForkRefusalReasonSchema.exclude(['not_a_chat']).safeParse(
        error.reason,
      );

      if (reason.success) {
        return errors('fork.refused', {
          reason: errors(`fork.reason.${reason.data}`),
        });
      }
    }

    return errors('fork.failed');
  }

  return { importRefusal, exportFailure, forkFailure };
}
