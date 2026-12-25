'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { CircleX, Info, LoaderCircle, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { DialogClose, DialogFooter } from '@/components/ui/dialog';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  describeAdminError,
  type AdminErrorContext,
  type AdminErrorText,
} from '@/lib/admin-errors';
import { fieldErrorText, type FieldRuleKey } from '@/lib/form-rules';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import { focusShellTarget } from '@/lib/focus';
import { logger } from '@/lib/logger';
import type { ErrorsTranslator } from '@/i18n/catalog';

/**
 * The tabs of a record page (a role, a user, a server): at a narrow width the list scrolls sideways without a
 * visible scrollbar, and never vertically — the active line sits inside the list's height, where the default would
 * put it a pixel below. The tabs start at the left: a centred list that overflows would cut its first tab beyond the
 * scroll's reach.
 */
export const RECORD_TABS = {
  list: 'no-scrollbar max-w-full justify-start overflow-x-auto overflow-y-hidden',
  tab: 'flex-none after:-bottom-1!',
} as const;

/** Caption 12 / 16 under a field or a switch (foundations, typography). */
export const CAPTION = 'text-caption';

/**
 * The one handling of a refused change for the panel's forms, confirmations and switches: logged once,
 * here, with the request's shape only (no body, so no secret), and turned into the UXRD text.
 */
export function describeRefusal(
  t: ErrorsTranslator,
  error: unknown,
  { logEvent, context }: { logEvent: string; context?: AdminErrorContext },
): AdminErrorText | null {
  if (isApiRequestError(error))
    logger.warn(`${logEvent}: refused`, describeApiError(error));
  else logger.error(`${logEvent}: failed`, { error });
  return describeAdminError(t, error, context);
}

/**
 * settings-form, form error: the refusal above the actions; takes focus when it appears and when its text
 * changes. Keyed by the rendered text, not by `children`: a refusal quoting the server is a node, and a node
 * built anew on each render must not pull focus back on every render.
 */
export function FormError({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const focusedText = useRef<string | null>(null);
  useEffect(() => {
    const text = ref.current?.textContent ?? null;
    if (text === focusedText.current) return;
    focusedText.current = text;
    ref.current?.focus();
  });
  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      className="flex items-start gap-2 rounded-md border border-destructive-border bg-destructive-subtle px-3 py-2 text-ui text-foreground outline-none"
    >
      <CircleX
        className="mt-0.5 size-4 shrink-0 text-destructive"
        aria-hidden
      />
      <p>{children}</p>
    </div>
  );
}

/** A quiet explanation in a form: what will happen, or why something is left out. */
export function FormNote({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-caption text-muted-foreground">
      <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      {children}
    </p>
  );
}

/** settings-form, warning: the consequence of a setting, placed at its field; it does not block saving. */
export function FormWarning({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-md border border-warning-border bg-warning-subtle px-3 py-2 text-ui text-foreground">
      <TriangleAlert
        className="mt-0.5 size-4 shrink-0 text-warning"
        aria-hidden
      />
      <div>{children}</div>
    </div>
  );
}

/**
 * settings-form, warning block with a question and its answers: an alert that takes focus when it appears, the
 * answers in a row, a column under a finger on a narrow screen.
 */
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

export type AdminTextFieldProps = {
  id: string;
  label: string;
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
  hint?: string;
  /** Mono 13 / 20 for technical values: addresses, ids, tokens. */
  mono?: boolean;
  type?: 'text' | 'email' | 'url';
  inputMode?: 'decimal' | 'numeric' | 'email' | 'url';
  maxLength?: number;
  /** The unit after the input, e.g. "hours". */
  suffix?: string;
  /** A button in the input's row: settings-form, "Save in place" with one field. */
  action?: ReactNode;
  /** The input's own width, e.g. `w-24` for a short number. */
  inputClassName?: string;
  /** "(optional)" after the label. */
  optional?: string;
  /** A growing text area instead of a single line. */
  multiline?: boolean;
  /** An example shown while the field is empty. */
  placeholder?: string;
};

/** One text field of a form: label, input, hint and field error (settings-form). */
export function AdminTextField({
  id,
  label,
  value,
  error,
  onChange,
  hint,
  mono = false,
  type = 'text',
  inputMode,
  maxLength,
  suffix,
  action,
  inputClassName,
  optional,
  multiline = false,
  placeholder,
}: AdminTextFieldProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [
    hint !== undefined ? hintId : null,
    error !== undefined ? errorId : null,
  ]
    .filter((part) => part !== null)
    .join(' ');
  const shared = {
    id,
    name: id,
    maxLength,
    value,
    placeholder,
    'aria-invalid': error !== undefined,
    'aria-describedby': describedBy === '' ? undefined : describedBy,
  };
  const input = multiline ? (
    <Textarea
      {...shared}
      className={inputClassName}
      onChange={(event) => onChange(event.target.value)}
    />
  ) : (
    <Input
      {...shared}
      type={type}
      inputMode={inputMode}
      autoComplete="off"
      className={cn(mono && 'font-mono text-mono', inputClassName)}
      onChange={(event) => onChange(event.target.value)}
    />
  );
  return (
    <Field data-invalid={error !== undefined} className="gap-2">
      <FieldLabel htmlFor={id} className="font-medium text-foreground">
        {label}
        {optional !== undefined && (
          <span className="font-normal text-muted-foreground"> {optional}</span>
        )}
      </FieldLabel>
      {suffix === undefined && action === undefined ? (
        input
      ) : (
        <div className="flex items-center gap-2">
          {input}
          {suffix !== undefined && (
            <span className="text-ui text-muted-foreground">{suffix}</span>
          )}
          {action}
        </div>
      )}
      {hint !== undefined && (
        <FieldDescription
          id={hintId}
          className={cn(CAPTION, '-mt-1 text-muted-foreground')}
        >
          {hint}
        </FieldDescription>
      )}
      <FieldError id={errorId} className={cn(CAPTION, '-mt-1')}>
        {error}
      </FieldError>
    </Field>
  );
}

export type AdminRadioOption<Value extends string> = {
  value: Value;
  label: string;
  /** What the choice means, under its radio; an unavailable choice says why. */
  hint?: string;
  disabled?: boolean;
};

export type AdminRadioFieldProps<Value extends string> = {
  label: string;
  value: Value;
  options: readonly AdminRadioOption<Value>[];
  onChange: (value: Value) => void;
  /** settings-form warning under the radios: the consequence of the choice; it does not block saving. */
  warning?: ReactNode;
};

/**
 * A one-of-several field of a form (settings-form, shadcn `radio-group`): legend, radios, a hint per choice, a
 * warning of the group.
 */
export function AdminRadioField<Value extends string>({
  label,
  value,
  options,
  onChange,
  warning,
}: AdminRadioFieldProps<Value>) {
  const id = useId();
  const warningId = `${id}-warning`;
  const hintId = (option: AdminRadioOption<Value>): string =>
    `${id}-${option.value}`;
  return (
    <FieldSet className="gap-2">
      <FieldLegend
        id={id}
        variant="label"
        className="mb-0 text-ui font-medium text-foreground"
      >
        {label}
      </FieldLegend>
      <RadioGroup
        aria-labelledby={id}
        aria-describedby={warning === undefined ? undefined : warningId}
        value={value}
        onValueChange={(next) => {
          const chosen = options.find((option) => option.value === next);
          if (chosen !== undefined) onChange(chosen.value);
        }}
        className="gap-2"
      >
        {options.map((option) => (
          <div key={option.value} className="flex flex-col gap-0.5">
            <Label className="flex w-fit items-center gap-2 text-ui font-normal text-foreground has-disabled:text-muted-foreground">
              <RadioGroupItem
                value={option.value}
                disabled={option.disabled}
                aria-describedby={
                  option.hint === undefined ? undefined : hintId(option)
                }
              />
              {option.label}
            </Label>
            {option.hint !== undefined && (
              <FieldDescription
                id={hintId(option)}
                className={cn(CAPTION, 'pl-6 text-muted-foreground')}
              >
                {option.hint}
              </FieldDescription>
            )}
          </div>
        ))}
      </RadioGroup>
      {warning !== undefined && (
        <div id={warningId}>
          <FormWarning>{warning}</FormWarning>
        </div>
      )}
    </FieldSet>
  );
}

export type AdminSelectOption = {
  value: string;
  /** The text of the closed field once this option is chosen. */
  label: string;
  /** What the open list shows for the option; the label when absent. */
  content?: ReactNode;
  disabled?: boolean;
};

export type AdminSelectFieldProps = {
  id: string;
  label: string;
  /** `null` — nothing chosen; the closed field then shows `emptyText`. */
  value: string | null;
  /** Shown while nothing is chosen; a field that always has a choice needs none. */
  emptyText?: string;
  options: readonly AdminSelectOption[];
  onChange: (value: string) => void;
  error: string | undefined;
  hint?: string;
  /** settings-form warning under the field: the consequence of the choice; it does not block saving. */
  warning?: ReactNode;
  disabled?: boolean;
};

/** A drop-down field of a form (settings-form, shadcn `select`): label, trigger, hint, warning, field error. */
export function AdminSelectField({
  id,
  label,
  value,
  emptyText,
  options,
  onChange,
  error,
  hint,
  warning,
  disabled = false,
}: AdminSelectFieldProps) {
  const hintId = `${id}-hint`;
  const warningId = `${id}-warning`;
  const errorId = `${id}-error`;
  const describedBy = [
    hint !== undefined ? hintId : null,
    warning !== undefined ? warningId : null,
    error !== undefined ? errorId : null,
  ]
    .filter((part) => part !== null)
    .join(' ');
  return (
    <Field data-invalid={error !== undefined} className="gap-2">
      <FieldLabel htmlFor={id} className="font-medium text-foreground">
        {label}
      </FieldLabel>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (typeof next === 'string') onChange(next);
        }}
        items={options.map((option) => ({
          value: option.value,
          label: option.label,
        }))}
      >
        <SelectTrigger
          id={id}
          className="w-full"
          aria-invalid={error !== undefined}
          aria-describedby={describedBy === '' ? undefined : describedBy}
        >
          <SelectValue placeholder={emptyText} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value}
              disabled={option.disabled === true}
            >
              {option.content ?? option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {hint !== undefined && (
        <FieldDescription
          id={hintId}
          className={cn(CAPTION, '-mt-1 text-muted-foreground')}
        >
          {hint}
        </FieldDescription>
      )}
      {warning !== undefined && (
        <div id={warningId}>
          <FormWarning>{warning}</FormWarning>
        </div>
      )}
      <FieldError id={errorId} className={cn(CAPTION, '-mt-1')}>
        {error}
      </FieldError>
    </Field>
  );
}

export type AdminFormApi<Values> = {
  values: Values;
  /** Sets a field's value and clears the error shown at it (settings-form, field error). */
  set: <Key extends keyof Values>(name: Key, value: Values[Key]) => void;
  /** Clears an error whose key is not a value of its own (e.g. `long.inputUsdPerMTok`). */
  clearError: (key: string) => void;
  /** Id and shown error of the field with this key. */
  field: (key: string) => { id: string; error: string | undefined };
  saving: boolean;
};

export type AdminFormProps<Values extends Record<string, unknown>> = {
  variant: 'page' | 'dialog';
  initialValues: Values;
  /** The form's pure field rule (`form-rules.ts`); an empty object lets the form send. */
  validate: (values: Values) => Partial<Record<string, FieldRuleKey>>;
  onSubmit: (values: Values) => Promise<void>;
  submitLabel: string;
  /** The submit button while the request runs, e.g. "Checking the server…"; a function when it depends on the values. "Saving…" unless told otherwise. */
  savingLabel?: string | ((values: Values) => string | undefined);
  /** False while the values hold nothing to send: the submit button is then unavailable. */
  hasChange?: (values: Values) => boolean;
  /** The toast after a save; a page says "Saved" unless told otherwise, a dialog says nothing. */
  savedText?: string | null;
  /** After a successful save: the page returns to its record, the dialog's owner closes it. */
  onSaved?: () => void;
  /** A page form's "Cancel"; a dialog's "Cancel" always closes the dialog. */
  onCancel?: () => void;
  /** Keys of `SecretField` values: emptied after a successful save, so a secret lives only until it is sent. */
  secretFields?: readonly (keyof Values)[];
  /** A function reads the context from the submitted values (a field the refusal names). */
  errorContext?: AdminErrorContext | ((values: Values) => AdminErrorContext);
  /** Names the change in the log, e.g. «admin: role create». */
  logEvent: string;
  children: (form: AdminFormApi<Values>) => ReactNode;
};

/**
 * A field error as the form keeps it: a rule's key is translated when shown, so a language switch while it is
 * visible changes it too; a server refusal arrives as text.
 */
type ShownFieldError = { rule: FieldRuleKey } | { text: string };

const shownErrorText = (
  t: ErrorsTranslator,
  shown: ShownFieldError | undefined,
): string | undefined =>
  shown === undefined
    ? undefined
    : 'rule' in shown
      ? fieldErrorText(t, shown.rule)
      : shown.text;

/**
 * KD-5: the panel's form. Checks on submit and sends nothing with field errors (focus on the first one in
 * order); disables itself while saving, so a second press sends nothing; shows a refusal at its field or
 * above the actions, keeping what was typed.
 */
export function AdminForm<Values extends Record<string, unknown>>({
  variant,
  initialValues,
  validate,
  onSubmit,
  submitLabel,
  savingLabel,
  hasChange,
  savedText,
  onSaved,
  onCancel,
  secretFields = [],
  errorContext,
  logEvent,
  children,
}: AdminFormProps<Values>) {
  const t = useTranslations('common');
  const tErrors = useTranslations('errors');
  const idPrefix = useId();
  const [values, setValues] = useState(initialValues);
  const [errors, setErrors] = useState<
    Partial<Record<string, ShownFieldError>>
  >({});
  const [formError, setFormError] = useState<ReactNode>(null);
  const toastText =
    savedText === undefined
      ? variant === 'page'
        ? t('saved')
        : null
      : savedText;
  const [saving, setSaving] = useState(false);
  /** Grows with every set of field errors shown, so focus moves to the first of them again. */
  const [fieldErrorsShown, setFieldErrorsShown] = useState(0);
  const savingRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  // Runs after the commit that enables the fields again, so the field can take focus.
  useEffect(() => {
    if (fieldErrorsShown === 0) return;
    formRef.current
      ?.querySelector<HTMLElement>('[aria-invalid="true"]')
      ?.focus();
  }, [fieldErrorsShown]);

  const showFieldErrors = (
    shown: Partial<Record<string, ShownFieldError>>,
  ): void => {
    setErrors(shown);
    setFieldErrorsShown((count) => count + 1);
  };

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (savingRef.current || hasChange?.(values) === false) return;
    setFormError(null);
    const checked = validate(values);
    const shown = Object.entries(checked).flatMap(([field, rule]) =>
      rule === undefined ? [] : [[field, { rule }]],
    );
    if (shown.length > 0) {
      showFieldErrors(Object.fromEntries(shown));
      return;
    }
    setErrors({});
    savingRef.current = true;
    setSaving(true);
    try {
      await onSubmit(values);
      logger.info(`${logEvent}: saved`);
      if (secretFields.length > 0) {
        setValues((current) =>
          secretFields.reduce(
            (next, key) => ({ ...next, [key]: undefined }),
            current,
          ),
        );
      }
      if (toastText !== null) toast.success(toastText);
      if (variant === 'page') focusShellTarget('page-title');
      onSaved?.();
    } catch (cause) {
      const refusal = describeRefusal(tErrors, cause, {
        logEvent,
        context:
          typeof errorContext === 'function'
            ? errorContext(values)
            : errorContext,
      });
      if (refusal === null) return;
      if (refusal.target !== 'form' && refusal.target in values)
        showFieldErrors({ [refusal.target]: { text: refusal.text } });
      else setFormError(refusal.text);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const api: AdminFormApi<Values> = {
    values,
    set: (name, value) => {
      setValues((current) => ({ ...current, [name]: value }));
      setErrors((shown) => ({ ...shown, [name]: undefined }));
    },
    clearError: (key) => setErrors((shown) => ({ ...shown, [key]: undefined })),
    field: (key) => ({
      id: `${idPrefix}-${key}`,
      error: shownErrorText(tErrors, errors[key]),
    }),
    saving,
  };

  const submit = (
    <Button type="submit" disabled={saving || hasChange?.(values) === false}>
      {saving && <LoaderCircle className="animate-spin" aria-hidden />}
      {saving
        ? ((typeof savingLabel === 'function'
            ? savingLabel(values)
            : savingLabel) ?? t('saving'))
        : submitLabel}
    </Button>
  );
  const cancel =
    variant === 'dialog' ? (
      <DialogClose
        render={<Button type="button" variant="outline" />}
        disabled={saving}
      >
        {t('cancel')}
      </DialogClose>
    ) : onCancel !== undefined ? (
      <Button
        type="button"
        variant="outline"
        disabled={saving}
        onClick={onCancel}
      >
        {t('cancel')}
      </Button>
    ) : null;

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={handleSubmit}
      className="flex max-w-150 flex-col gap-4"
    >
      {/* A disabled fieldset disables every native field and button inside while the request runs. */}
      <fieldset disabled={saving} className="contents">
        <FieldGroup className="gap-4">{children(api)}</FieldGroup>
      </fieldset>
      {formError !== null && <FormError>{formError}</FormError>}
      {variant === 'dialog' ? (
        <DialogFooter className="md:justify-start">
          {submit}
          {cancel}
        </DialogFooter>
      ) : (
        <div className="flex gap-2">
          {submit}
          {cancel}
        </div>
      )}
    </form>
  );
}
