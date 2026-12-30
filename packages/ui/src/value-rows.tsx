'use client';

import { ChevronRightIcon } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { ScriptToggle } from './script-toggle';
import { cn } from './utils';
import { EMPTY, type ValueRow } from './value-row-format';

const CAPTION = 'text-muted-foreground text-caption font-medium';
/** Value text: Data in the tool-call block, UI in the decision card (tool-call.md, argument rows). */
const VALUE_TEXT = {
  data: 'text-caption',
  ui: 'text-ui',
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
        'bg-surface-recessed text-foreground max-h-80 overflow-auto rounded-md p-2.5 font-mono text-mono break-words whitespace-pre-wrap',
        className,
      )}
    >
      {children}
    </pre>
  );
}

type Density = keyof typeof VALUE_TEXT;

/** One pair «label — value» of a description list; a nested object or list is a list of its own, indented under its label. */
function RowPair({
  row: { label, value },
  density,
}: {
  row: ValueRow;
  density: Density;
}) {
  const t = useTranslations('agents');
  const nested = value.kind === 'rows' && value.rows.length > 0;
  return (
    <div className="contents">
      <dt className={cn(CAPTION, 'pt-0.5 break-words', nested && 'col-span-2')}>
        {label}
      </dt>
      {nested ? (
        <dd className="col-span-2 min-w-0 ps-3">
          <RowList rows={value.rows} density={density} />
        </dd>
      ) : (
        <dd
          className={cn(
            'text-foreground min-w-0 break-words whitespace-pre-wrap',
            value.kind === 'code' ? 'font-mono text-mono' : VALUE_TEXT[density],
          )}
        >
          {value.kind === 'message'
            ? t(value.key)
            : value.kind === 'rows'
              ? EMPTY
              : value.text}
        </dd>
      )}
    </div>
  );
}

/** Rows «label — value»; `children` — more pairs of the same list. */
export function RowList({
  rows,
  density,
  children,
}: {
  rows: readonly ValueRow[];
  density: Density;
  children?: ReactNode;
}) {
  return (
    <dl className="grid grid-cols-[fit-content(33.333%)_minmax(0,1fr)] gap-x-3 gap-y-1">
      {rows.map((row) => (
        <RowPair key={row.key} row={row} density={density} />
      ))}
      {children}
    </dl>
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
  density: Density;
  /** A code run's script: the last row, behind "Show script" (code-execution UXRD, KD-1, KD-2). */
  script?: { label: string; text: string };
};

/**
 * The arguments or the result of a tool call for the user (tool-call.md, argument rows):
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
        <RowList rows={rows} density={density}>
          {script !== undefined && (
            <div className="contents">
              <dt className={cn(CAPTION, 'pt-0.5 break-words')}>
                {script.label}
              </dt>
              <ScriptToggle script={script.text} density={density} />
            </div>
          )}
        </RowList>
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
