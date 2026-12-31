'use client';

import { useEffect } from 'react';

import { CopyAction, useCopyToClipboard } from '../elements';
import { useShellServices } from '../lib/shell';

/** "Copy" under a message or a report; "Copied" goes to the shell's only live region. */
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
