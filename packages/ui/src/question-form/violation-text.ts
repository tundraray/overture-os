'use client';

import { useFormatter, useTranslations } from 'use-intl';

import type {
  FormField,
  FormValue,
  FormViolationKind,
} from '@overture-os/contracts';

import { formatFormDate } from './answer-text';

/**
 * The error under a field: it names what to fix (question-card.md, Content Rules, «Ошибки полей»). A violation the
 * field's own bounds do not explain — what only the server found — is «This value doesn't fit».
 */
export function useViolationText(): (
  field: FormField,
  kind: FormViolationKind,
  value: FormValue | undefined,
) => string {
  const t = useTranslations('agents.question.errors');
  const format = useFormatter();

  return (field, kind, value) => {
    if (kind === 'required') return t('required');
    if (kind === 'not_integer') return t('integer');
    if (kind === 'bad_format' && field.kind === 'text') {
      if (field.format === 'email') return t('email');
      if (field.format === 'url') return t('url');
    }
    if (kind === 'out_of_range') {
      if (field.kind === 'text' && field.minLength !== undefined) {
        return t('minLength', { min: field.minLength });
      }
      if (field.kind === 'number' && typeof value === 'number') {
        if (field.min !== undefined && value < field.min) {
          return t('min', { min: format.number(field.min) });
        }
        if (field.max !== undefined) {
          return t('max', { max: format.number(field.max) });
        }
      }
      if (field.kind === 'date' && typeof value === 'string') {
        if (field.min !== undefined && value < field.min) {
          return t('notBefore', {
            date: formatFormDate(format, field.min, field.withTime),
          });
        }
        if (field.max !== undefined) {
          return t('notAfter', {
            date: formatFormDate(format, field.max, field.withTime),
          });
        }
      }
    }
    if (
      kind === 'selection_count' &&
      field.kind === 'select' &&
      field.minSelected !== undefined
    ) {
      return t('chooseAtLeast', { min: field.minSelected });
    }

    return t('invalid');
  };
}
