'use client';

import { useTranslations } from 'use-intl';

import {
  describeRefusal,
  FormError,
  ConfirmDialog as SharedConfirmDialog,
  type ConfirmDialogProps as SharedProps,
} from '@overture-os/ui';

import { logger } from '@/lib/logger';

type ConfirmDialogProps = Omit<
  SharedProps,
  'renderError' | 'focusAfterConfirm'
> & {
  focusTitleAfterConfirm?: boolean;
  logEvent: string;
};

export function ConfirmDialog({
  logEvent,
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
        const refusal = describeRefusal(tErrors, cause, { logEvent, logger });
        return refusal === null ? null : <FormError>{refusal.text}</FormError>;
      }}
    />
  );
}
