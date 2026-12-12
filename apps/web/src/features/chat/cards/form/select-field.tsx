'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Combobox } from '@base-ui/react/combobox';
import { CheckIcon, ChevronDownIcon, SearchIcon, XIcon } from 'lucide-react';
import type { FormField } from '@overture-os/contracts';
import { Segments } from '@/components/segments';
import {
  SHEET_BACKDROP,
  SHEET_POPUP,
  SHEET_POSITIONER,
  SheetHandle,
} from '@/components/ui/bottom-sheet';
import {
  SELECT_TRIGGER,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { FIELD_SURFACE, type FieldInputProps } from './form-fields';

type SelectFormField = Extract<FormField, { kind: 'select' }>;
type SelectProps = FieldInputProps<readonly string[]> & {
  field: SelectFormField;
};

/** Up to four short options read at a glance as segments (question-card.md, «Виды полей»). */
const SEGMENTS_MAX = 4;
const SEGMENT_LABEL_MAX = 16;
/** Past twelve options the list opens with a search. */
const PLAIN_LIST_MAX = 12;

/** A selected segment looks like the active tab of a tab row: `--background` and `--shadow-xs` on `--muted`. */
function SegmentsSelect({
  field,
  id,
  describedBy,
  disabled,
  value,
  onChange,
}: Pick<
  SelectProps,
  'field' | 'describedBy' | 'disabled' | 'value' | 'onChange'
> & { id: string | undefined }) {
  return (
    <Segments
      aria-label={field.label}
      aria-describedby={describedBy}
      id={id}
      items={field.options.map((option) => ({ value: option, label: option }))}
      value={value[0] ?? null}
      disabled={disabled}
      onChange={(next) => onChange([next])}
      className="bg-muted inline-flex h-9 w-max items-center gap-0.5 rounded-md p-0.5 touch:h-10"
      segmentClassName="h-8 border-transparent rounded-sm whitespace-nowrap data-checked:bg-background data-checked:shadow-xs data-checked:text-foreground touch:h-9"
    />
  );
}

/**
 * Segments while they fit one row, else the list (question-card.md, «Виды полей»): an inert copy of the row, out of
 * the flow, gives the width the segments need, measured against the field's column as it resizes.
 */
function FittingSegments(props: SelectProps) {
  const column = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const box = column.current;
    const row = copy.current?.firstElementChild;
    if (box === null || !(row instanceof HTMLElement)) return;
    const measure = () => setFits(row.offsetWidth <= box.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={column} className="relative min-w-0">
      <div
        ref={copy}
        aria-hidden
        inert
        className="invisible absolute inset-x-0 top-0 h-0 overflow-hidden"
      >
        <SegmentsSelect
          field={props.field}
          id={undefined}
          describedBy={undefined}
          disabled
          value={[]}
          onChange={() => undefined}
        />
      </div>
      {fits ? <SegmentsSelect {...props} /> : <ListSelect {...props} />}
    </div>
  );
}

function ListSelect({
  field,
  id,
  describedBy,
  invalid,
  disabled,
  value,
  onChange,
  onBlur,
}: SelectProps) {
  return (
    <Select
      value={value[0] ?? null}
      disabled={disabled}
      onValueChange={(next: string | null) =>
        onChange(next === null ? [] : [next])
      }
      onOpenChange={(open) => {
        if (!open) onBlur();
      }}
    >
      <SelectTrigger
        id={id}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        aria-required={field.required || undefined}
        className={cn(FIELD_SURFACE, 'w-full')}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {field.options.map((option) => (
          <SelectItem key={option} value={option}>
            {option}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Several answers among up to twelve: checkbox chips that wrap; at the limit the unchosen ones are unavailable. */
function ChipsSelect({
  field,
  id,
  describedBy,
  invalid,
  disabled,
  value,
  onChange,
  onBlur,
}: SelectProps) {
  const full =
    field.maxSelected !== undefined && value.length >= field.maxSelected;
  return (
    <div
      id={id}
      role="group"
      aria-label={field.label}
      aria-describedby={describedBy}
      onBlur={onBlur}
      className="flex flex-wrap gap-1.5"
    >
      {field.options.map((option) => {
        const checked = value.includes(option);
        return (
          <button
            key={option}
            type="button"
            role="checkbox"
            aria-checked={checked}
            aria-invalid={invalid || undefined}
            disabled={disabled || (full && !checked)}
            onClick={() =>
              onChange(
                checked
                  ? value.filter((label) => label !== option)
                  : [...value, option],
              )
            }
            className={cn(
              'focus-visible:ring-ring flex h-7 items-center gap-1 rounded-md border px-2 text-ui outline-none focus-visible:ring-2 touch:h-9',
              checked
                ? 'bg-state-active text-foreground border-transparent'
                : cn(
                    'border-input text-foreground hover:bg-state-hover',
                    FIELD_SURFACE,
                  ),
              'disabled:text-subtle-foreground disabled:cursor-not-allowed disabled:hover:bg-background',
            )}
          >
            {checked && <CheckIcon aria-hidden className="size-3.5" />}
            {option}
          </button>
        );
      })}
    </div>
  );
}

const SEARCH_ROW =
  'relative flex h-8 cursor-default items-center gap-2 rounded-md pr-2 pl-7 text-ui text-foreground outline-hidden select-none data-disabled:text-subtle-foreground data-highlighted:bg-state-active max-md:h-10';

/**
 * More than twelve options: the list opens with «Search…», which filters by substring regardless of case. With several
 * answers the list stays open after a choice and the chosen ones stand under the field as chips with «×».
 */
function SearchSelect({
  field,
  id,
  describedBy,
  invalid,
  disabled,
  value,
  onChange,
  onBlur,
}: SelectProps) {
  const t = useTranslations('agents.question');
  const full =
    field.multi &&
    field.maxSelected !== undefined &&
    value.length >= field.maxSelected;
  const shown = field.multi ? null : (value[0] ?? null);
  const list = (
    <Combobox.Portal>
      <Combobox.Backdrop className={SHEET_BACKDROP} />
      <Combobox.Positioner
        sideOffset={4}
        align="start"
        className={cn('isolate z-50', SHEET_POSITIONER)}
      >
        <Combobox.Popup
          className={cn(
            'flex max-h-[min(var(--available-height),22.5rem)] w-(--anchor-width) min-w-60 flex-col overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md',
            SHEET_POPUP,
          )}
        >
          <SheetHandle />
          <div className="border-border flex h-9 shrink-0 items-center gap-2 border-b px-2">
            <SearchIcon
              aria-hidden
              className="text-subtle-foreground size-4 shrink-0"
            />
            <Combobox.Input
              placeholder={t('search')}
              aria-label={t('search')}
              className="text-foreground placeholder:text-muted-foreground h-full min-w-0 flex-1 bg-transparent text-ui outline-hidden"
            />
          </div>
          <Combobox.Empty className="text-muted-foreground flex h-8 items-center justify-center text-caption empty:hidden">
            {t('nothingFound')}
          </Combobox.Empty>
          <Combobox.List className="min-h-0 flex-1 overflow-y-auto p-1 empty:hidden">
            {(option: string) => (
              <Combobox.Item
                key={option}
                value={option}
                disabled={full && !value.includes(option)}
                className={SEARCH_ROW}
              >
                <span className="pointer-events-none absolute left-2 flex items-center">
                  <Combobox.ItemIndicator>
                    <CheckIcon className="size-3.5" />
                  </Combobox.ItemIndicator>
                </span>
                <span className="min-w-0 flex-1 truncate">{option}</span>
              </Combobox.Item>
            )}
          </Combobox.List>
        </Combobox.Popup>
      </Combobox.Positioner>
    </Combobox.Portal>
  );
  const trigger = (
    <Combobox.Trigger
      id={id}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      aria-required={field.required || undefined}
      className={cn(SELECT_TRIGGER, FIELD_SURFACE, 'h-9 w-full')}
    >
      <span
        className={cn(
          'min-w-0 flex-1 truncate text-left',
          shown === null && 'text-muted-foreground',
        )}
      >
        {shown ?? ''}
      </span>
      <ChevronDownIcon aria-hidden className="text-muted-foreground size-4" />
    </Combobox.Trigger>
  );
  const onOpenChange = (open: boolean) => {
    if (!open) onBlur();
  };
  if (field.multi)
    return (
      <div className="flex flex-col gap-1.5">
        <Combobox.Root
          multiple
          items={field.options}
          value={[...value]}
          onValueChange={(next: string[]) => onChange(next)}
          onOpenChange={onOpenChange}
          disabled={disabled}
        >
          {trigger}
          {list}
        </Combobox.Root>
        {value.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {value.map((label) => (
              <span
                key={label}
                className="bg-state-active text-foreground flex h-7 items-center gap-1 rounded-md pr-1 pl-2 text-ui"
              >
                {label}
                <button
                  type="button"
                  aria-label={t('removeOption', { label })}
                  disabled={disabled}
                  onClick={() =>
                    onChange(value.filter((chosen) => chosen !== label))
                  }
                  className="hover:bg-state-hover focus-visible:ring-ring flex size-5 items-center justify-center rounded-sm outline-none focus-visible:ring-2"
                >
                  <XIcon aria-hidden className="size-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
    );
  return (
    <Combobox.Root
      items={field.options}
      value={shown}
      onValueChange={(next: string | null) =>
        onChange(next === null ? [] : [next])
      }
      onOpenChange={onOpenChange}
      disabled={disabled}
    >
      {trigger}
      {list}
    </Combobox.Root>
  );
}

/**
 * A list field by its size (question-card.md, «Виды полей»): segments for up to four short options of one answer, a
 * list of the component set for up to twelve and for segments that do not fit one row, checkbox chips for up to twelve with several answers, and a list with a
 * search past twelve.
 */
export function SelectField(props: SelectProps) {
  const { field } = props;
  if (field.options.length > PLAIN_LIST_MAX) return <SearchSelect {...props} />;
  if (field.multi) return <ChipsSelect {...props} />;
  if (
    field.options.length <= SEGMENTS_MAX &&
    field.options.every((option) => option.length <= SEGMENT_LABEL_MAX)
  )
    return <FittingSegments {...props} />;
  return <ListSelect {...props} />;
}
