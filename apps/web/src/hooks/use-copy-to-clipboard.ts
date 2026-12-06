'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { logger } from '@/lib/logger';

export type UseCopyToClipboardOptions = {
  copiedDuration?: number;
};

/** Copies text and shows "Copied" for `copiedDuration`; a failure is logged and shown as a notice. */
export const useCopyToClipboard = ({
  copiedDuration = 3000,
}: UseCopyToClipboardOptions = {}) => {
  const t = useTranslations('common');
  const [isCopied, setIsCopied] = useState<boolean>(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const scopeGenerationRef = useRef(0);

  useEffect(
    () => () => {
      scopeGenerationRef.current += 1;
      if (copiedTimerRef.current === undefined) return;

      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = undefined;
      setIsCopied(false);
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

    if (copiedTimerRef.current !== undefined) {
      clearTimeout(copiedTimerRef.current);
    }
    setIsCopied(true);
    copiedTimerRef.current = setTimeout(() => {
      copiedTimerRef.current = undefined;
      setIsCopied(false);
    }, copiedDuration);
  };

  return { isCopied, copyToClipboard };
};
