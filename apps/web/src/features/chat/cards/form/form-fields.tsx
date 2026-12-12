'use client';

import { useId, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { CircleXIcon } from 'lucide-react';
import {
  FORM_MULTILINE_MAX_LENGTH,
  FORM_TEXT_MAX_LENGTH,
  type FieldsStep,
  type FormField,
} from '@overture-os/contracts';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import type { FieldDraft, FormDraft } from './form-draft';
import { DateField } from './date-field';
import { SelectField } from './select-field';

/** Fields stand on `--background`, not on the stack's tint, where a field without its own fill is lost (part 12). */
export const FIELD_SURFACE = 'bg-background';

/** What a field's input receives from its row: ids, the error state and the change of its value. */
export type FieldInputProps<Draft extends FieldDraft> = {
  id: string;
  describedBy: string | undefined;
  invalid: boolean;
  disabled: boolean;
  value: Draft;
  onChange: (value: Draft) => void;
  onBlur: () => void;
};

const TEXT_TYPE = { plain: 'text', email: 'email', url: 'url' } as const;

const NUMBER_TEXT = /^-?\d*([.,]\d*)?$/;
const INTEGER_TEXT = /^-?\d*$/;

/** One step of ↑/↓ on a typed number; text that is not a number yet starts from zero. */
function stepped(text: string, by: number): string {
  const value = Number(text.trim().replace(',', '.'));
  return String((Number.isFinite(value) ? value : 0) + by);
}

/** The input of a field by its kind (question-card.md, «Виды полей»); a checkbox has its own row. */
function FieldInput({
  field,
  ...input
}: FieldInputProps<FieldDraft> & {
  field: Exclude<FormField, { kind: 'checkbox' }>;
}) {
  const { id, describedBy, invalid, disabled, value, onChange, onBlur } = input;
  const aria = {
    id,
    'aria-describedby': describedBy,
    'aria-invalid': invalid || undefined,
    'aria-required': field.required || undefined,
  };
  const text = typeof value === 'string' ? value : '';
  switch (field.kind) {
    case 'text':
      return (
        <Input
          {...aria}
          type={TEXT_TYPE[field.format]}
          inputMode={field.format === 'plain' ? undefined : field.format}
          value={text}
          maxLength={field.maxLength ?? FORM_TEXT_MAX_LENGTH}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          className={FIELD_SURFACE}
        />
      );
    case 'multiline':
      return (
        <Textarea
          {...aria}
          value={text}
          maxLength={field.maxLength ?? FORM_MULTILINE_MAX_LENGTH}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          // Three lines to start, growing with the text up to eight, then it scrolls inside.
          className={cn(FIELD_SURFACE, 'min-h-19 max-h-44 overflow-y-auto')}
        />
      );
    case 'number': {
      const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        onChange(stepped(text, event.key === 'ArrowUp' ? 1 : -1));
      };
      return (
        <span className="flex items-center gap-2">
          <Input
            {...aria}
            inputMode={field.integer ? 'numeric' : 'decimal'}
            value={text}
            disabled={disabled}
            onChange={(event) => {
              const next = event.target.value;
              if ((field.integer ? INTEGER_TEXT : NUMBER_TEXT).test(next))
                onChange(next);
            }}
            onKeyDown={onKeyDown}
            onBlur={onBlur}
            className={cn(FIELD_SURFACE, 'w-40 text-right tabular-nums')}
          />
          {field.unit !== undefined && (
            <span className="text-muted-foreground text-ui">{field.unit}</span>
          )}
        </span>
      );
    }
    case 'date':
      return <DateField field={field} {...input} value={text} />;
    case 'select':
      return (
        <SelectField
          field={field}
          {...input}
          value={Array.isArray(value) ? value : []}
        />
      );
  }
}

/** The lines under an input: «optional», the hint, the error (part 12). */
function FieldNotes({
  ids,
  optional,
  hint,
  error,
}: {
  ids: { optional: string; hint: string; error: string };
  optional: boolean;
  hint: string | undefined;
  error: string | null;
}) {
  const t = useTranslations('agents.question');
  return (
    <>
      {optional && (
        <p id={ids.optional} className="text-muted-foreground text-caption">
          {t('optional')}
        </p>
      )}
      {hint !== undefined && (
        <p
          id={ids.hint}
          className="text-muted-foreground text-body break-words"
        >
          {hint}
        </p>
      )}
      {error !== null && (
        <p
          id={ids.error}
          className="text-destructive flex items-center gap-1 text-caption"
        >
          <CircleXIcon aria-hidden className="size-3.5 shrink-0" />
          {error}
        </p>
      )}
    </>
  );
}

/**
 * A field's row (part 12): from a 560 px body the label stands in a 136 px column on the left, in line with the
 * input's first line; narrower, and always for a multiline field, it stands above the input.
 */
function FieldRow({
  field,
  error,
  value,
  disabled,
  onChange,
  onBlur,
}: {
  field: FormField;
  error: string | null;
  value: FieldDraft;
  disabled: boolean;
  onChange: (value: FieldDraft) => void;
  onBlur: () => void;
}) {
  const id = useId();
  const ids = { optional: `${id}-o`, hint: `${id}-h`, error: `${id}-e` };
  // A checkbox always has a value, so it is never marked optional.
  const optional = !field.required && field.kind !== 'checkbox';
  const describedBy =
    [
      optional ? ids.optional : null,
      field.hint === undefined ? null : ids.hint,
      error === null ? null : ids.error,
    ]
      .filter((part) => part !== null)
      .join(' ') || undefined;
  const notes = (
    <FieldNotes ids={ids} optional={optional} hint={field.hint} error={error} />
  );
  const columns = field.kind !== 'multiline';

  if (field.kind === 'checkbox')
    return (
      <div className="grid gap-1.5 @min-[35rem]:grid-cols-[8.5rem_minmax(0,1fr)] @min-[35rem]:gap-x-3">
        <div className="flex min-w-0 flex-col gap-1 @min-[35rem]:col-start-2">
          <label className="flex cursor-pointer items-start gap-2 touch:min-h-10">
            <Checkbox
              id={id}
              className="mt-0.5"
              checked={value === true}
              disabled={disabled}
              aria-describedby={describedBy}
              aria-invalid={error !== null || undefined}
              onCheckedChange={(checked) => onChange(checked)}
            />
            <span className="text-foreground text-ui font-medium break-words">
              {field.label}
            </span>
          </label>
          <div className="flex flex-col gap-1 pl-6">{notes}</div>
        </div>
      </div>
    );

  return (
    <div
      className={cn(
        'grid gap-1.5',
        columns &&
          '@min-[35rem]:grid-cols-[8.5rem_minmax(0,1fr)] @min-[35rem]:gap-x-3',
      )}
    >
      <label
        htmlFor={id}
        className={cn(
          'text-foreground text-ui font-medium break-words',
          columns && '@min-[35rem]:pt-2',
        )}
      >
        {field.label}
      </label>
      <div className="flex min-w-0 flex-col gap-1">
        <FieldInput
          field={field}
          id={id}
          describedBy={describedBy}
          invalid={error !== null}
          disabled={disabled}
          value={value}
          onChange={onChange}
          onBlur={onBlur}
        />
        {notes}
      </div>
    </div>
  );
}

/** A section's heading: its title and a line to the right edge (part 11). */
function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-muted-foreground shrink-0 text-caption font-medium">
        {children}
      </span>
      <span aria-hidden className="bg-approval-border h-px flex-1" />
    </div>
  );
}

/** The body of a `fields` step: its sections, 16 px apart, and their fields, 12 px apart (parts 11 and 12). */
export function FieldsStepBody({
  step,
  draft,
  errors,
  disabled,
  onChange,
  onBlur,
  className,
}: {
  step: FieldsStep;
  draft: FormDraft;
  /** The shown error of a field by its id. */
  errors: Readonly<Record<string, string>>;
  disabled: boolean;
  onChange: (id: string, value: FieldDraft) => void;
  onBlur: (id: string) => void;
  /** The bottom sheet takes the size container away, so its labels always stand above (question-card.md, «Узкий экран»). */
  className?: string;
}) {
  return (
    <div className={cn('@container flex flex-col gap-4', className)}>
      {step.sections.map((section, index) => (
        <section key={index} className="flex flex-col gap-3">
          {section.title !== undefined && (
            <SectionTitle>{section.title}</SectionTitle>
          )}
          {section.fields.map((field) => (
            <FieldRow
              key={field.id}
              field={field}
              error={errors[field.id] ?? null}
              value={draft.fields[field.id] ?? ''}
              disabled={disabled}
              onChange={(value) => onChange(field.id, value)}
              onBlur={() => onBlur(field.id)}
            />
          ))}
        </section>
      ))}
    </div>
  );
}
