'use client';

import { useEffect } from 'react';
import { CheckIcon, CopyIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { useShellServices } from '@/lib/shell/shell-services';

/** TH-10 "Copy" under a message or a report; "Copied" goes to the shell's only live region (UXRD, announcements). */
export function CopyTextButton({ getText }: { getText: () => string }) {
  const { announcer } = useShellServices();
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  const t = useTranslations('chat');

  useEffect(() => {
    if (isCopied) announcer.getState().announce('announce.copied');
  }, [isCopied, announcer]);

  return (
    <TooltipIconButton
      tooltip={t('copy')}
      onClick={() => void copyToClipboard(getText())}
    >
      {isCopied ? (
        <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
      ) : (
        <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
      )}
    </TooltipIconButton>
  );
}
