'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronRightIcon } from 'lucide-react';
import { ScriptToggle } from '@/features/chat/cards/script-toggle';
import type {
  RowValue,
  ValueRow,
} from '@/features/chat/cards/value-row-format';
import { cn } from '@/lib/utils';

const CAPTION = 'text-muted-foreground text-xs leading-4 font-medium';
/** Value text: Data in the tool-call block, UI in the decision card (tool-call.md, argument rows). */
const VALUE_TEXT = {
  data: 'text-xs',
  ui: 'text-sm leading-5',
} as const;

/** Exact JSON or a result as it came: Mono 12 / 18 on `--surface-recessed`, at most 320 px high, scrolls inside. */
function RawBlock({
  id,
  label,
  className,
  children,
}: {
  id?: string;
  label: string;
  className?: string;
  children: string;
}) {
  return (
    <pre
      id={id}
      role="region"
      aria-label={label}
      tabIndex={0}
      className={cn(
        'bg-surface-recessed text-foreground max-h-80 overflow-auto rounded-md p-2.5 font-mono text-code break-words whitespace-pre-wrap',
        className,
      )}
    >
      {children}
    </pre>
  );
}

export type ValueRowsProps = {
  /** "Arguments" or "Result". */
  label: string;
  /** Rows «label — value»; null shows `raw` alone, always open. */
  rows: ValueRow[] | null;
  /** The exact JSON of the value, or the value as it came. */
  raw: string;
  /** Whether the rows carry the "Show as JSON" disclosure: the arguments do, a result does not. */
  disclosure: boolean;
  density: keyof typeof VALUE_TEXT;
  /** A code run's script: the last row, behind "Show script" (code-execution UXRD, KD-1, KD-2). */
  script?: { label: string; text: string };
};

/**
 * The arguments or the result of a tool call for the employee (tool-call.md, argument rows):
 * rows «label — value» as a description list and, for the arguments, a collapsed disclosure that opens
 * the exact JSON under the rows. Shared by the tool-call block and the decision card.
 */
export function ValueRows({
  label,
  rows,
  raw,
  disclosure,
  density,
  script,
}: ValueRowsProps) {
  const t = useTranslations('agents');
  const [rawOpen, setRawOpen] = useState(false);
  const rawId = useId();
  const shown = (value: RowValue): string =>
    value.kind === 'message' ? t(value.key) : value.text;

  if (rows === null) {
    return (
      <div data-slot="value-rows" className="flex flex-col gap-1">
        <p className={CAPTION}>{label}</p>
        <RawBlock label={label}>{raw}</RawBlock>
      </div>
    );
  }

  return (
    <div
      data-slot="value-rows"
      role="region"
      aria-label={label}
      className="flex flex-col gap-1"
    >
      <p className={CAPTION}>{label}</p>
      {(rows.length > 0 || script !== undefined) && (
        <dl className="grid grid-cols-[fit-content(33.333%)_minmax(0,1fr)] gap-x-3 gap-y-1">
          {rows.map((row) => (
            <div key={row.key} className="contents">
              <dt className={cn(CAPTION, 'pt-0.5 break-words')}>{row.label}</dt>
              <dd
                className={cn(
                  'text-foreground min-w-0 break-words whitespace-pre-wrap',
                  row.value.kind === 'json'
                    ? 'col-span-2 font-mono text-code'
                    : VALUE_TEXT[density],
                )}
              >
                {shown(row.value)}
              </dd>
            </div>
          ))}
          {script !== undefined && (
            <div className="contents">
              <dt className={cn(CAPTION, 'pt-0.5 break-words')}>
                {script.label}
              </dt>
              <ScriptToggle script={script.text} density={density} />
            </div>
          )}
        </dl>
      )}
      {disclosure && (
        <button
          type="button"
          aria-expanded={rawOpen}
          aria-controls={rawOpen ? rawId : undefined}
          onClick={() => setRawOpen((open) => !open)}
          className={cn(
            CAPTION,
            'hover:text-foreground flex h-6 items-center gap-1 self-start rounded-sm touch:h-9',
          )}
        >
          <ChevronRightIcon
            aria-hidden
            className={cn(
              'size-3.5 transition-transform duration-(--duration-fast)',
              rawOpen && 'rotate-90',
            )}
          />
          {t(rawOpen ? 'valueRows.hideJson' : 'valueRows.showJson')}
        </button>
      )}
      {rawOpen && (
        <RawBlock
          id={rawId}
          label="JSON"
          className="animate-in fade-in-0 duration-(--duration-fast)"
        >
          {raw}
        </RawBlock>
      )}
    </div>
  );
}
