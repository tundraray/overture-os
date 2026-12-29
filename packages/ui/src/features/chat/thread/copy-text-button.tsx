'use client';

import { useEffect } from 'react';
import { CopyAction } from '../../../message-actions';
import { useCopyToClipboard } from '../../../use-copy-to-clipboard';
import { useShellServices } from '../../../lib/shell/shell-services';

/** TH-10 "Copy" under a message or a report; "Copied" goes to the shell's only live region (UXRD, announcements). */
export function CopyTextButton({ getText }: { getText: () => string }) {
  const { announcer } = useShellServices();
  const { isCopied, copyToClipboard } = useCopyToClipboard();

  useEffect(() => {
    if (isCopied) announcer.getState().announce('announce.copied');
  }, [isCopied, announcer]);

  return (
    <CopyAction
      copied={isCopied}
      onCopy={() => void copyToClipboard(getText())}
    />
  );
}
