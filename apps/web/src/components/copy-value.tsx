'use client';

import { useEffect, useId, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useShellServices } from '@/lib/shell/shell-services';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';

/** settings-form, value copied: the check stays 2 s. */
const COPIED_MS = 2000;

/** settings-form, value to copy: a read-only Mono value with its copy button. */
export function CopyValue({ label, value }: { label: string; value: string }) {
  const t = useTranslations('admin.copy');
  const labelId = useId();
  const { announcer } = useShellServices();
  const { isCopied, copyToClipboard } = useCopyToClipboard({
    copiedDuration: COPIED_MS,
  });
  // Controlled from the first render: the tooltip is open on hover or focus and for the 2 s of "Copied".
  const [hinted, setHinted] = useState(false);

  useEffect(() => {
    if (isCopied) announcer.getState().announce('announce.copied');
  }, [isCopied, announcer]);

  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="flex flex-col gap-1.5"
    >
      <div id={labelId} className="text-sm font-medium text-foreground">
        {label}
      </div>
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 rounded-md bg-muted px-2.5 py-1 font-mono text-code break-all text-foreground">
          {value}
        </code>
        <TooltipProvider>
          <Tooltip open={isCopied || hinted} onOpenChange={setHinted}>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('label', { label })}
                  onClick={() => void copyToClipboard(value)}
                />
              }
            >
              {isCopied ? <Check aria-hidden /> : <Copy aria-hidden />}
            </TooltipTrigger>
            <TooltipContent>
              {isCopied ? t('copied') : t('label', { label })}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
    </div>
  );
}
