'use client';

import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import { useLogger } from './app-platform';
import { useCopyFeedback } from './message-actions';

export type UseCopyToClipboardOptions = {
  copiedDuration?: number;
};

/** Copies text and shows "Copied" for `copiedDuration`; a failure is logged and shown as a notice. */
export const useCopyToClipboard = ({
  copiedDuration,
}: UseCopyToClipboardOptions = {}) => {
  const t = useTranslations('common');
  const logger = useLogger();
  const { copied: isCopied, showCopied } = useCopyFeedback(copiedDuration);
  const scopeGenerationRef = useRef(0);

  useEffect(
    () => () => {
      scopeGenerationRef.current += 1;
    },
    [],
  );

  const copyToClipboard = async (value: string): Promise<void> => {
    if (!value) return;

    const scopeGeneration = scopeGenerationRef.current;

    try {
      // No clipboard outside a secure context: the call throws and lands in the catch.
      await navigator.clipboard.writeText(value);
    } catch (error) {
      logger.warn('copying to the clipboard failed', {
        error: error instanceof Error ? error.name : 'unknown',
      });

      toast.error(t('copyFailed'));
      return;
    }

    if (scopeGeneration !== scopeGenerationRef.current) return;

    showCopied();
  };

  return { isCopied, copyToClipboard };
};
