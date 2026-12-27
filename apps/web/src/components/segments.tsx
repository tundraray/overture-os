'use client';

import { cn } from '@overture-os/ui';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';

/** A segment of a two-to-four-way choice (schedule-rule.md, part «Вид»). */
const SEGMENT_CLASS = cn(
  'h-9 touch:h-10',
  'inline-flex items-center justify-center rounded-md border border-border px-3 text-ui text-muted-foreground hover:bg-state-hover data-checked:bg-secondary data-checked:font-medium data-checked:text-foreground data-disabled:cursor-not-allowed data-disabled:opacity-50',
);

/**
 * Segments of one choice in a row (schedule-rule.md, part «Вид»): a radio group whose radios are the segments, so
 * arrows move between them and the picked one keeps focus. The schedule rule's «Когда», «Мои промпты» «Где искать»,
 * the outline's filter and the view of «Задачи» take it.
 */
export function Segments<V extends string>({
  items,
  value,
  onChange,
  disabled,
  className,
  segmentClassName,
  ...name
}: {
  items: readonly { value: V; label: string }[];
  /** Null — no segment chosen yet. */
  value: V | null;
  onChange: (value: V) => void;
  disabled?: boolean;
  /** The row's layout. */
  className?: string;
  /** A segment's size where its place needs another. */
  segmentClassName?: string;
  id?: string;
  'aria-describedby'?: string;
} & ({ 'aria-label': string } | { 'aria-labelledby': string })) {
  return (
    <RadioGroup
      {...name}
      disabled={disabled}
      value={value}
      onValueChange={(next) => {
        const picked = items.find((item) => item.value === next);
        if (picked !== undefined) onChange(picked.value);
      }}
      className={className}
    >
      {items.map((item) => (
        <Radio.Root
          key={item.value}
          value={item.value}
          className={cn(SEGMENT_CLASS, segmentClassName)}
        >
          {item.label}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
