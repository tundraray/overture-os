'use client';

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { PlusIcon, XIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  TRACKER_LABEL_MAX_LENGTH,
  TrackerLabelSchema,
} from '@overture-os/contracts';
import { ShellLink } from '@/components/shell-link';
import { Button } from '@/components/ui/button';
import { trackerPath } from '@/lib/shell-route';
import { cn } from '@/lib/utils';

/** The look of a label: the source variant of the state badge, one line up to 160 px (tracker-labels.md, Anatomy). */
const LABEL =
  'inline-flex max-w-40 items-center rounded-sm border border-border text-xs leading-4 text-muted-foreground';

/** A label's ×: 16 px with a 12 px icon, 36 px under a finger (tracker-labels.md, Anatomy 3). */
const REMOVE =
  'flex size-4 shrink-0 items-center justify-center rounded-sm text-subtle-foreground focus-inset hover:text-foreground touch:size-9';

/** How many labels the text variant shows before "+{N}". */
const SHOWN_LABELS = 2;

/** The first labels a row or a card shows and how many more there are. */
export function shownLabels(labels: readonly string[]): {
  shown: readonly string[];
  more: number;
} {
  return {
    shown: labels.slice(0, SHOWN_LABELS),
    more: Math.max(0, labels.length - SHOWN_LABELS),
  };
}

/** The text variant in a row or a card: the first two labels and "+{N}"; decorative, the link's name says them. */
export function TrackerLabelsText({ labels }: { labels: readonly string[] }) {
  const t = useTranslations('tracker.row');
  if (labels.length === 0) return null;
  const { shown, more } = shownLabels(labels);
  return (
    <span aria-hidden className="flex min-w-0 shrink items-center gap-1">
      {shown.map((label) => (
        <span key={label} title={label} className={cn(LABEL, 'px-1.5 py-0.5')}>
          <span className="truncate">{label}</span>
        </span>
      ))}
      {more > 0 && (
        <span
          title={t('moreLabels', { count: more })}
          className="text-xs leading-4 whitespace-nowrap text-muted-foreground"
        >
          +{more}
        </span>
      )}
    </span>
  );
}

/**
 * The edit variant in the task's properties (tracker-labels.md): every label is a link to "Tasks" filtered by it
 * with its ×, then "+ Label" that opens the field. Enter reads the text by the contracts' label schema and adds the
 * label unless the task has it; the field stays open for the next one. A refused label comes back into the field.
 */
export function TrackerLabelsEditor({
  labels,
  saving,
  onAdd,
  onRemove,
}: {
  labels: readonly string[];
  /** Added labels whose save is still running: they stand at 60 % opacity. */
  saving: ReadonlySet<string>;
  onAdd: (label: string) => Promise<boolean>;
  onRemove: (label: string) => void;
}) {
  const t = useTranslations('tracker.properties');
  const listRef = useRef<HTMLUListElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState<string | null>(null);
  /** After a removal: the index whose × takes focus, or "+ Label" when no label stands there. */
  const focusAt = useRef<number | null>(null);

  // Runs after the render without the removed label: the next label's × now stands at its index.
  useLayoutEffect(() => {
    if (focusAt.current === null) return;
    const removes =
      listRef.current?.querySelectorAll<HTMLButtonElement>('[data-remove]');
    (removes?.[focusAt.current] ?? addRef.current)?.focus();
    focusAt.current = null;
  });

  const close = (): void => {
    setText(null);
    requestAnimationFrame(() => addRef.current?.focus());
  };

  async function add(typed: string): Promise<void> {
    const parsed = TrackerLabelSchema.safeParse(typed);
    if (!parsed.success) {
      close();
      return;
    }
    setText('');
    if (labels.includes(parsed.data)) return;
    if (!(await onAdd(parsed.data))) {
      setText(typed);
      inputRef.current?.focus();
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void add(event.currentTarget.value);
  };

  return (
    <div className="flex flex-col items-start gap-1">
      {labels.length > 0 && (
        <ul
          ref={listRef}
          aria-label={t('labels')}
          className="flex flex-wrap gap-1"
        >
          {labels.map((label, index) => (
            <li
              key={label}
              className={cn(LABEL, saving.has(label) && 'opacity-60')}
            >
              <ShellLink
                href={trackerPath(label)}
                aria-label={t('labelLink', { label })}
                title={label}
                className="min-w-0 truncate rounded-l-sm py-0.5 pl-1.5 focus-inset hover:bg-state-hover"
              >
                {label}
              </ShellLink>
              <button
                type="button"
                data-remove
                aria-label={t('removeLabel', { label })}
                onClick={() => {
                  focusAt.current = index;
                  onRemove(label);
                }}
                className={REMOVE}
              >
                <XIcon aria-hidden className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {text === null ? (
        <Button
          ref={addRef}
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 touch:h-9"
          onClick={() => setText('')}
        >
          <PlusIcon aria-hidden />
          {t('addLabel')}
        </Button>
      ) : (
        <input
          ref={inputRef}
          autoFocus
          aria-label={t('newLabel')}
          maxLength={TRACKER_LABEL_MAX_LENGTH}
          value={text}
          size={Math.max(text.length, 1)}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => {
            if (text.trim() === '') setText(null);
          }}
          className="h-6 max-w-50 min-w-24 rounded-sm border border-input bg-transparent px-1.5 text-xs leading-4 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      )}
    </div>
  );
}

/** The filter variant over the list (tracker-labels.md, TX-03): "Label:", the label and its × that clears the filter. */
export function TrackerLabelFilter({
  label,
  onClear,
}: {
  label: string;
  onClear: () => void;
}) {
  const t = useTranslations('tracker.list');
  return (
    <div className="flex min-w-0 items-center gap-1">
      <span className="text-xs leading-4 text-muted-foreground">
        {t('labelFilter')}
      </span>
      <span className={LABEL}>
        <span title={label} className="truncate py-0.5 pl-1.5">
          {label}
        </span>
        <button
          type="button"
          aria-label={t('removeLabelFilter', { label })}
          onClick={onClear}
          className={REMOVE}
        >
          <XIcon aria-hidden className="size-3" />
        </button>
      </span>
    </div>
  );
}
