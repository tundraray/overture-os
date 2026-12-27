'use client';

import { cn } from '@overture-os/ui';
import { useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronRightIcon } from 'lucide-react';

/** Mono 12 / 18: up to 320 px in the tool-call block, whole in the decision card (tool-call.md). */
const CODE = {
  data: { block: 'max-h-80 overflow-auto text-mono', line: 'min-h-[18px]' },
  ui: { block: 'text-mono', line: 'min-h-[18px]' },
} as const;

export type CodeDensity = keyof typeof CODE;

/** The JavaScript line terminators: the card's lines are the lines the engine executes (KD-9). */
const LINE_TERMINATOR = /\r\n|[\n\r\u2028\u2029]/;

/** The chevron disclosure of a code block, collapsed by default (tool-call.md). */
export function DisclosureButton({
  open,
  controls,
  onToggle,
  label,
  children,
}: {
  open: boolean;
  /** The id of the opened block. */
  controls: string;
  onToggle: () => void;
  /** The accessible name when the visible text alone does not say what opens. */
  label?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      onClick={onToggle}
      className="text-muted-foreground hover:text-foreground flex h-6 items-center gap-1 rounded-sm text-caption font-medium touch:h-9"
    >
      <ChevronRightIcon
        aria-hidden
        className={cn(
          'size-3.5 transition-transform duration-(--duration-fast)',
          open && 'rotate-90',
        )}
      />
      {children}
    </button>
  );
}

/** A code block with numbered lines, shown as it is (tool-call.md, argument rows). */
export function CodeLines({
  text,
  label,
  density,
  id,
}: {
  text: string;
  label: string;
  density: CodeDensity;
  id?: string;
}) {
  const lines = text.split(LINE_TERMINATOR);
  const numberWidth = `${String(lines.length).length}ch`;
  return (
    <div
      id={id}
      role="region"
      aria-label={label}
      // Only the bounded block scrolls, so only it is a focus stop for the arrow keys.
      tabIndex={density === 'data' ? 0 : undefined}
      className={cn(
        'bg-surface-recessed text-foreground animate-in fade-in-0 rounded-md p-2.5 font-mono duration-(--duration-fast)',
        CODE[density].block,
      )}
    >
      {lines.map((line, index) => (
        // Lines are positional: the text is shown as it is and never reordered.
        <div key={index} className={cn('flex gap-3', CODE[density].line)}>
          <span
            aria-hidden
            style={{ minWidth: numberWidth }}
            className="text-muted-foreground shrink-0 text-end tabular-nums select-none"
          >
            {index + 1}
          </span>
          <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">
            {line}
          </span>
        </div>
      ))}
    </div>
  );
}

export type ScriptToggleProps = {
  /** The script exactly as it went to the tool. */
  script: string;
  density: CodeDensity;
};

/**
 * The value of the "Script" row (tool-call.md, argument rows): a disclosure, collapsed by default
 * (KD-1), that opens the whole script as a code block on its own line under the row. Renders the row's
 * `dd` parts, so it stands in a `dl` right after the row's `dt`.
 */
export function ScriptToggle({ script, density }: ScriptToggleProps) {
  const t = useTranslations('agents');
  const [open, setOpen] = useState(false);
  const blockId = useId();

  return (
    <>
      <dd className="min-w-0">
        <DisclosureButton
          open={open}
          controls={blockId}
          onToggle={() => setOpen((value) => !value)}
        >
          {t(open ? 'runCode.hideScript' : 'runCode.showScript')}
        </DisclosureButton>
      </dd>
      {open && (
        <dd className="col-span-2 min-w-0">
          <CodeLines
            id={blockId}
            text={script}
            label={t('runCode.script')}
            density={density}
          />
        </dd>
      )}
    </>
  );
}
