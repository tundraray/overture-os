'use client';

import { TriangleAlert } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { useTranslations } from 'use-intl';

import { cn } from '../utils';

export { FormError } from '../form-feedback';
export const CAPTION = 'text-caption';
/**
 * Characters over `limit`, 0 within it. The length is the string's `length`, as the `contracts` schema's `max`
 * counts it, so the counter and the server never disagree (agent-guidance design-web.md KD-4).
 */
export const textOverflow = (text: string, limit: number): number =>
  Math.max(0, text.length - limit);

/**
 * Part 4: the characters left, or how far over the limit in `--destructive` when `left` is below zero. It describes
 * the field; only a crossing of the limit, either way, is announced.
 */
export function Counter({ id, left }: { id?: string; left: number }) {
  const t = useTranslations('common.instructionField');
  const over = left < 0;
  const shown = over ? t('over', { count: -left }) : t('left', { count: left });
  const [wasOver, setWasOver] = useState(over);
  const [announced, setAnnounced] = useState('');
  if (wasOver !== over) {
    setWasOver(over);
    setAnnounced(shown);
  }
  return (
    <>
      <p
        id={id}
        className={cn(
          CAPTION,
          'self-end font-medium tabular-nums',
          over ? 'text-destructive' : 'text-muted-foreground',
        )}
      >
        {shown}
      </p>
      <span aria-live="polite" className="sr-only">
        {announced}
      </span>
    </>
  );
}

export function FormChoice({
  question,
  children,
}: {
  question: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      className="flex flex-col gap-2 rounded-md border border-warning-border bg-warning-subtle px-3 py-2 text-ui text-foreground outline-none"
    >
      <p className="flex items-start gap-2">
        <TriangleAlert
          className="mt-0.5 size-4 shrink-0 text-warning"
          aria-hidden
        />
        {question}
      </p>
      <div className="flex flex-wrap gap-2 max-md:flex-col max-md:items-stretch">
        {children}
      </div>
    </div>
  );
}
export function ShimmerLabel({
  active = true,
  className,
  ...props
}: ComponentProps<'span'> & { active?: boolean }) {
  return <span className={cn(active && 'shimmer', className)} {...props} />;
}
