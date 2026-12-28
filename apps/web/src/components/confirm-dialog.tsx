'use client';

import {
  ConfirmDialog as SharedConfirmDialog,
  type ConfirmDialogProps as SharedProps,
} from '@overture-os/ui';
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { describeRefusal, FormError } from './admin-form';

export type ConfirmDialogProps = Omit<
  SharedProps,
  'renderError' | 'focusAfterConfirm'
> & {
  focusTitleAfterConfirm?: boolean;
} & (
    | { logEvent: string; refusalText?: undefined }
    | { logEvent?: undefined; refusalText: (cause: unknown) => ReactNode }
  );

export function ConfirmDialog({
  logEvent,
  refusalText,
  focusTitleAfterConfirm,
  ...props
}: ConfirmDialogProps) {
  const tErrors = useTranslations('errors');
  return (
    <SharedConfirmDialog
      {...props}
      focusAfterConfirm={() =>
        focusTitleAfterConfirm
          ? document.querySelector('[data-shell-focus="page-title"]')
          : null
      }
      renderError={(cause) => {
        const error = refusalText
          ? refusalText(cause)
          : describeRefusal(tErrors, cause, { logEvent })?.text;
        return error == null ? null : <FormError>{error}</FormError>;
      }}
    />
  );
}
