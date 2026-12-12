'use client';

import type { SyntaxHighlighterProps } from '@assistant-ui/react-markdown';
import { CodeXmlIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, type Ref, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { PlainCodeBlock } from './markdown-text';

/**
 * The caption row under a fragment the answer draws itself — a visualization, a diagram — and its code on request
 * (inline-visualization.md, anatomy 2–3): the block's name in Caption, the actions, then the "Show code" toggle; the
 * ordinary code block opens and closes under the row in 150 ms.
 */
export function FenceCaption({
  ref,
  label,
  actions,
  ...codeBlock
}: SyntaxHighlighterProps & {
  ref?: Ref<HTMLDivElement>;
  label: string;
  actions?: ReactNode;
}) {
  const t = useTranslations('chat.codeFence');
  const codeId = useId();
  const [codeShown, setCodeShown] = useState(false);

  return (
    <>
      <div
        ref={ref}
        className="mt-1 flex min-w-0 items-center justify-between gap-2"
      >
        <span
          title={label}
          className="text-muted-foreground min-w-0 flex-1 truncate text-caption"
        >
          {label}
        </span>
        {actions}
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={codeShown}
          aria-controls={codeId}
          className="aria-pressed:bg-muted shrink-0"
          onClick={() => setCodeShown((current) => !current)}
        >
          <CodeXmlIcon aria-hidden />
          {t(codeShown ? 'hide' : 'show')}
        </Button>
      </div>
      <div
        id={codeId}
        inert={!codeShown}
        className={cn(
          'grid transition-[grid-template-rows] duration-(--duration-fast)',
          codeShown ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <PlainCodeBlock {...codeBlock} />
        </div>
      </div>
    </>
  );
}
