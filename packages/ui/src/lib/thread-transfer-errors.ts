'use client';

import { useTranslations } from 'use-intl';

import { threadRefusal } from '@overture-os/client';
import {
  ForkRefusalReasonSchema,
  ThreadsErrorCodeSchema,
} from '@overture-os/contracts';

import { firstMessageRefusal } from './reply-failure';

export function useThreadTransferErrors() {
  const t = useTranslations('shell');
  const errors = useTranslations('errors');

  function importRefusal(error: unknown): string | null {
    const refusal = threadRefusal(error);
    if (!refusal) return null;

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
    const refusal = threadRefusal(error);
    return refusal?.code === 'EXPORT_TOO_LARGE' && refusal.limitMb !== undefined
      ? t('export.tooLarge', { limit: refusal.limitMb })
      : t('export.failed');
  }

  function forkFailure(error: unknown) {
    const refusal = threadRefusal(error);
    if (refusal?.code === ThreadsErrorCodeSchema.enum.FORK_REFUSED) {
      const reason = ForkRefusalReasonSchema.exclude(['not_a_chat']).safeParse(
        refusal.reason,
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
