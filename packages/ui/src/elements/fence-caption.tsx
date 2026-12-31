'use client';

import { CodeXmlIcon } from 'lucide-react';
import { useId, useState, type ReactNode, type Ref } from 'react';
import { useTranslations } from 'use-intl';

import { cn } from '../lib';

import { Button } from './button';

/**
 * The caption row under a fragment the answer draws itself — a visualization, a diagram — and its code on request
 * (inline-visualization.md, anatomy 2–3): the block's name in Caption, the actions, then the "Show code" toggle; the
 * ordinary code block opens and closes under the row in 150 ms.
 */
export function FenceCaption({
  ref,
  label,
  actions,
  children,
}: {
  children: ReactNode;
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
        <div className="min-h-0 overflow-hidden">{children}</div>
      </div>
    </>
  );
}
