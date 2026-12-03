'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useTranslations } from 'next-intl';
import { RadioGroup as RadioGroupPrimitive } from '@base-ui/react/radio-group';
import { Radio as RadioPrimitive } from '@base-ui/react/radio';
import { Info, LoaderCircle } from 'lucide-react';
import {
  CAPTION,
  describeRefusal,
  FormChoice,
  FormError,
  FormWarning,
} from '@/components/admin-form';
import { TextDiff } from '@/components/text-diff';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useResource } from '@/hooks/use-resource';
import { useShellServices } from '@/features/shell/shell-actions';
import { SCREEN_EDIT } from '@/features/shell/leave-guard';
import { logger } from '@/lib/logger';
import { cn } from '@/lib/utils';

/** How long "Saved" stays in the save row (instruction-field.md, States). */
const SAVED_SHOWN_MS = 4000;

/**
 * Characters over `limit`, 0 within it. The length is the string's `length`, as the `contracts` schema's `max`
 * counts it, so the counter and the server never disagree (agent-guidance design-web.md KD-4).
 */
export const textOverflow = (text: string, limit: number): number =>
  Math.max(0, text.length - limit);

/**
 * Part 4: the characters left, or how far over the limit in `--destructive`. It describes the field; only a crossing
 * of the limit, either way, is announced.
 */
function Counter({
  id,
  text,
  limit,
}: {
  id: string;
  text: string;
  limit: number;
}) {
  const t = useTranslations('common.instructionField');
  const over = textOverflow(text, limit);
  const shown =
    over > 0
      ? t('over', { count: over })
      : t('left', { count: limit - text.length });
  const [wasOver, setWasOver] = useState(over > 0);
  const [announced, setAnnounced] = useState('');
  if (wasOver !== over > 0) {
    setWasOver(over > 0);
    setAnnounced(shown);
  }
  return (
    <>
      <p
        id={id}
        className={cn(
          CAPTION,
          'self-end font-medium tabular-nums',
          over > 0 ? 'text-destructive' : 'text-muted-foreground',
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

/** The field error "Shorten the text by …" under the field. */
function OverflowError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className={cn(CAPTION, 'text-destructive font-medium')}>
      {children}
    </p>
  );
}

type CardVariantProps = {
  variant: 'card';
  /** The longest text, in characters. */
  limit: number;
  /** The text the card shows while it waits or once decided. */
  text: string;
  /** The text while editing; null outside it, and the field is then the text itself. */
  draft: string | null;
  onDraftChange: (draft: string) => void;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  /** "Save with edits" found the draft over the limit. */
  tooLong: boolean;
  busy: boolean;
  /** The card's heading: the field's name. */
  labelledBy: string;
  /** The line in place of an empty text. */
  emptyText: string;
  placeholder: string;
};

/**
 * The card variant (instruction-field.md, Variants): parts 3 and 4 inside the card of a personal instruction. The card
 * owns the draft, the buttons and the outcome; this draws the text or the field and the counter.
 */
function CardField({
  limit,
  text,
  draft,
  onDraftChange,
  fieldRef,
  tooLong,
  busy,
  labelledBy,
  emptyText,
  placeholder,
}: CardVariantProps) {
  const t = useTranslations('common.instructionField');
  const id = useId();
  const counterId = `${id}-counter`;
  const errorId = `${id}-error`;
  if (draft === null) {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        {text === '' ? (
          <p className="text-muted-foreground text-sm leading-5">{emptyText}</p>
        ) : (
          <p className="text-foreground text-sm leading-5 break-words whitespace-pre-wrap">
            {text}
          </p>
        )}
        <Counter id={counterId} text={text} limit={limit} />
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Textarea
        ref={fieldRef}
        value={draft}
        disabled={busy}
        placeholder={placeholder}
        aria-labelledby={labelledBy}
        aria-invalid={tooLong || undefined}
        aria-describedby={tooLong ? `${counterId} ${errorId}` : counterId}
        onChange={(event) => onDraftChange(event.target.value)}
        className="min-h-0 text-sm leading-5"
      />
      <Counter id={counterId} text={draft} limit={limit} />
      {tooLong && (
        <OverflowError id={errorId}>
          {t('cut', { count: textOverflow(draft, limit) })}
        </OverflowError>
      )}
    </div>
  );
}

type OrganisationVariantProps = {
  variant: 'organisation';
  /** The longest text, in characters. */
  limit: number;
  title: string;
  description: string;
  warning: ReactNode;
  placeholder: string;
  /** The resource key of the read, and the log's area. */
  resourceKey: string;
  read: () => Promise<{ text: string }>;
  /** Saves the text; the answer's text becomes the saved one. */
  write: (text: string) => Promise<{ text: string }>;
  /** Names the save in the log, e.g. «admin: organisation instructions». */
  logEvent: string;
};

/**
 * The organization variant (instruction-field.md): the section reads its text on open (read-on-open.md) and shows no field
 * until the text is there, so an empty field never reads as an empty instruction.
 */
function OrganisationField(props: OrganisationVariantProps) {
  const t = useTranslations('common.instructionField');
  const headingId = useId();
  const resource = useResource(props.read, props.resourceKey);
  const saved = resource.data?.text;
  return (
    <section
      aria-labelledby={saved === undefined ? undefined : headingId}
      className="flex max-w-160 flex-col gap-3"
    >
      {resource.status === 'loading' && saved === undefined ? (
        <>
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-[calc(6*26px+18px)] w-full" />
        </>
      ) : saved === undefined ? (
        <>
          <h2 className="text-base leading-6 font-semibold">{props.title}</h2>
          <div className="flex flex-col items-start gap-2">
            <p className="text-foreground text-sm">{t('loadFailed')}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={resource.reload}
            >
              {t('retry')}
            </Button>
          </div>
        </>
      ) : (
        <OrganisationEditor {...props} headingId={headingId} initial={saved} />
      )}
    </section>
  );
}

/** The section once its text is read: the changed mark, the save row, Ctrl+S and the leave question (KD-4, Flow 2). */
function OrganisationEditor({
  limit,
  title,
  description,
  warning,
  placeholder,
  write,
  logEvent,
  headingId,
  initial,
}: OrganisationVariantProps & { headingId: string; initial: string }) {
  const t = useTranslations('common.instructionField');
  const tCommon = useTranslations('common');
  const tErrors = useTranslations('errors');
  const { leaveGuard } = useShellServices();
  const id = useId();
  const descriptionId = `${id}-description`;
  const counterId = `${id}-counter`;
  const errorId = `${id}-error`;
  const [saved, setSaved] = useState(initial);
  const [text, setText] = useState(initial);
  const [tooLong, setTooLong] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [formError, setFormError] = useState<ReactNode>(null);
  const savingRef = useRef(false);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const changed = text !== saved;

  useEffect(() => {
    if (changed) leaveGuard.hold(SCREEN_EDIT, { kind: 'instructions', title });
    else leaveGuard.release(SCREEN_EDIT);
  }, [changed, title, leaveGuard]);
  useEffect(() => () => leaveGuard.release(SCREEN_EDIT), [leaveGuard]);

  useEffect(() => {
    if (!justSaved) return;
    const timer = setTimeout(() => setJustSaved(false), SAVED_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [justSaved]);

  const change = (next: string): void => {
    setText(next);
    setTooLong(false);
    setJustSaved(false);
  };

  async function save(): Promise<void> {
    if (savingRef.current || !changed) return;
    setFormError(null);
    if (textOverflow(text, limit) > 0) {
      setTooLong(true);
      fieldRef.current?.focus();
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const answer = await write(text);
      // The log names the save and the length, never the text (Security Considerations).
      logger.info(`${logEvent}: saved`, { length: answer.text.length });
      setSaved(answer.text);
      setText(answer.text);
      setJustSaved(true);
    } catch (cause) {
      const refusal = describeRefusal(tErrors, cause, { logEvent });
      if (refusal !== null) setFormError(refusal.text);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  // Runs after the commit that enables the field again, so focus lands on "Save" (instruction-field.md, States).
  useEffect(() => {
    if (justSaved) saveRef.current?.focus();
  }, [justSaved]);

  const onFieldKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's')
      return;
    event.preventDefault();
    void save();
  };

  const describedBy = [descriptionId, counterId, tooLong ? errorId : null]
    .filter((part) => part !== null)
    .join(' ');

  return (
    <>
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="text-base leading-6 font-semibold">
          {title}
        </h2>
        <p id={descriptionId} className={cn(CAPTION, 'text-muted-foreground')}>
          {description}
        </p>
      </div>
      <FormWarning>{warning}</FormWarning>
      <div className="flex flex-col gap-1">
        <Textarea
          ref={fieldRef}
          value={text}
          disabled={saving}
          placeholder={placeholder}
          aria-labelledby={headingId}
          aria-describedby={describedBy}
          aria-invalid={tooLong || undefined}
          onChange={(event) => change(event.target.value)}
          onKeyDown={onFieldKeyDown}
          className="min-h-[calc(6*26px+18px)] text-base leading-6.5 md:max-h-[50vh] md:overflow-y-auto md:text-base"
        />
        <Counter id={counterId} text={text} limit={limit} />
        {tooLong && (
          <OverflowError id={errorId}>
            {t('cut', { count: textOverflow(text, limit) })}
          </OverflowError>
        )}
      </div>
      {formError !== null && <FormError>{formError}</FormError>}
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-2 max-[30rem]:flex-col max-[30rem]:items-stretch">
        <div className={cn(CAPTION, 'text-muted-foreground min-w-0')}>
          {changed && (
            <p className="animate-in fade-in-0 flex items-center gap-1.5 duration-(--duration-fast)">
              <span
                aria-hidden
                className="bg-muted-foreground size-1.5 shrink-0 rounded-full"
              />
              {t('changed')}
            </p>
          )}
          <p aria-live="polite">
            {justSaved && !changed && (
              <span className="animate-in fade-in-0 duration-(--duration-fast)">
                {tCommon('saved')}
              </span>
            )}
          </p>
        </div>
        <div className="flex gap-2 max-[30rem]:flex-col max-[30rem]:items-stretch">
          {changed && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={() => change(saved)}
            >
              {t('discard')}
            </Button>
          )}
          <Button
            ref={saveRef}
            type="button"
            size="sm"
            className="aria-disabled:opacity-50"
            aria-disabled={!changed || undefined}
            aria-busy={saving || undefined}
            onClick={() => void save()}
          >
            {saving && <LoaderCircle className="animate-spin" aria-hidden />}
            {saving ? tCommon('saving') : t('save')}
          </Button>
        </div>
      </div>
    </>
  );
}

type DocumentMode = 'edit' | 'preview';

/** Who changed the saved text under the edit, when, and the text it is now. */
type ChangedUnder = { who: string; at: string; text: string };

type DocumentVariantProps = {
  variant: 'document';
  /** The longest text, in characters. */
  limit: number;
  text: string;
  /** Where the caret stands; the field puts it back there when it mounts again. */
  cursor: number;
  mode: DocumentMode;
  /** Every change of the text, the caret and the mode. */
  onChange: (
    change: Partial<{ text: string; cursor: number; mode: DocumentMode }>,
  ) => void;
  /** The unsaved text drawn as the document tab draws the saved one. */
  preview: ReactNode;
  /** The text differs from the saved one it started from. */
  changed: boolean;
  /** Who changed the saved text under the edit, when, and its current text; null — it did not change. */
  changedUnder: ChangedUnder | null;
  /** «Save» found the saved text changed: the choice above the save row. */
  choosing: boolean;
  saving: boolean;
  /** The save failed: the form error above the save row; null — none. */
  error: ReactNode;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  /** «Save» and Ctrl/Cmd+S with the text within the limit. */
  onSave: () => void;
  onKeepMine: () => void;
  onTakeCurrent: () => void;
  onCancel: () => void;
};

/** The textarea of the document variant: back on mount, the caret stands where the edit left it. */
function DocumentTextarea({
  fieldRef,
  cursor,
  ...props
}: ComponentProps<typeof Textarea> & {
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  cursor: number;
}) {
  const initialCursor = useRef(cursor);
  useEffect(() => {
    fieldRef.current?.setSelectionRange(
      initialCursor.current,
      initialCursor.current,
    );
  }, [fieldRef]);
  return <Textarea ref={fieldRef} {...props} />;
}

/** «Edit · Preview»: a radio group drawn as segments (design-web.md KD-6); ←/→ switch the mode. */
function ModeSwitch({
  mode,
  onChange,
}: {
  mode: DocumentMode;
  onChange: (mode: DocumentMode) => void;
}) {
  const t = useTranslations('common.instructionField.document');
  const item =
    'text-muted-foreground hover:text-foreground data-checked:bg-background data-checked:text-foreground data-checked:shadow-xs inline-flex h-full items-center rounded-md px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring';
  return (
    <RadioGroupPrimitive
      aria-label={t('modeLabel')}
      value={mode}
      onValueChange={(value) =>
        onChange(value === 'preview' ? 'preview' : 'edit')
      }
      className="bg-muted inline-flex h-9 w-fit items-center rounded-lg p-1"
    >
      <RadioPrimitive.Root value="edit" className={item}>
        {t('edit')}
      </RadioPrimitive.Root>
      <RadioPrimitive.Root value="preview" className={item}>
        {t('preview')}
      </RadioPrimitive.Root>
    </RadioGroupPrimitive>
  );
}

/**
 * The choice when «Save» finds the saved text changed under the edit (document-coediting DE-04): «Keep mine»,
 * «Take current» and «Show difference», which puts the comparison in place of the field.
 */
function SaveChoice({
  changedUnder,
  onKeepMine,
  onTakeCurrent,
  onCompare,
  compareRef,
  saving,
}: {
  changedUnder: ChangedUnder;
  onKeepMine: () => void;
  onTakeCurrent: () => void;
  onCompare: () => void;
  compareRef: RefObject<HTMLButtonElement | null>;
  saving: boolean;
}) {
  const t = useTranslations('common.instructionField.document');
  return (
    <FormChoice
      question={t('choice', { who: changedUnder.who, at: changedUnder.at })}
    >
      <Button
        type="button"
        size="sm"
        className="max-md:h-9"
        disabled={saving}
        onClick={onKeepMine}
      >
        {t('keepMine')}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="max-md:h-9"
        disabled={saving}
        onClick={onTakeCurrent}
      >
        {t('takeCurrent')}
      </Button>
      <Button
        ref={compareRef}
        type="button"
        variant="outline"
        size="sm"
        className="max-md:h-9"
        onClick={onCompare}
      >
        {t('showDifference')}
      </Button>
    </FormChoice>
  );
}

/**
 * The document variant (instruction-field.md; document-coediting DE-02, DE-04): a controlled field without its own
 * read or leave hold — the text, the caret and the mode live in the edit draft (design-web.md KD-1, KD-6).
 */
function DocumentField({
  limit,
  text,
  cursor,
  mode,
  onChange,
  preview,
  changed,
  changedUnder,
  choosing,
  saving,
  error,
  fieldRef,
  onSave,
  onKeepMine,
  onTakeCurrent,
  onCancel,
}: DocumentVariantProps) {
  const t = useTranslations('common.instructionField');
  const tDocument = useTranslations('common.instructionField.document');
  const tCommon = useTranslations('common');
  const id = useId();
  const hintId = `${id}-hint`;
  const counterId = `${id}-counter`;
  const errorId = `${id}-error`;
  const [tooLong, setTooLong] = useState(false);
  const [comparing, setComparing] = useState(false);
  const compareRef = useRef<HTMLButtonElement>(null);
  // A closed choice takes its comparison with it, so the next choice opens over the field.
  if (comparing && !choosing) setComparing(false);
  const comparison = comparing ? changedUnder : null;

  const save = (): void => {
    if (saving || !changed) return;
    if (textOverflow(text, limit) > 0) {
      setTooLong(true);
      if (mode === 'preview') onChange({ mode: 'edit' });
      fieldRef.current?.focus();
      return;
    }
    onSave();
  };

  const onFieldKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's')
      return;
    event.preventDefault();
    save();
  };

  const describedBy = [hintId, counterId, tooLong ? errorId : null]
    .filter((part) => part !== null)
    .join(' ');

  return (
    <div className="flex flex-1 flex-col gap-3">
      <div aria-live="polite">
        {changedUnder !== null && (
          <p
            className={cn(
              CAPTION,
              'text-muted-foreground flex items-start gap-1.5',
            )}
          >
            <Info aria-hidden className="text-info mt-0.5 size-3.5 shrink-0" />
            {tDocument('changedUnder', {
              who: changedUnder.who,
              at: changedUnder.at,
            })}
          </p>
        )}
      </div>
      {comparison !== null ? (
        // «−» — lines of the current text the edit drops, «+» — the edit's own (uxrd KD-5).
        <TextDiff
          before={comparison.text}
          after={text}
          title={tDocument('compareTitle')}
          backLabel={tDocument('backToEditing')}
          onBack={() => {
            setComparing(false);
            compareRef.current?.focus();
          }}
        />
      ) : (
        <>
          <ModeSwitch
            mode={mode}
            onChange={(next) => onChange({ mode: next })}
          />
          <div className="flex flex-col gap-1">
            {mode === 'edit' ? (
              <DocumentTextarea
                fieldRef={fieldRef}
                cursor={cursor}
                value={text}
                disabled={saving}
                aria-label={tDocument('fieldName')}
                aria-describedby={describedBy}
                aria-invalid={tooLong || undefined}
                onChange={(event) => {
                  setTooLong(false);
                  onChange({
                    text: event.target.value,
                    cursor: event.target.selectionStart,
                  });
                }}
                onSelect={(event) =>
                  onChange({ cursor: event.currentTarget.selectionStart })
                }
                onKeyDown={onFieldKeyDown}
                className="min-h-[calc(6*26px+18px)] text-base leading-6.5 md:text-base"
              />
            ) : (
              <div className="min-h-[calc(6*26px+18px)]">{preview}</div>
            )}
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
              <p id={hintId} className={cn(CAPTION, 'text-muted-foreground')}>
                {tDocument('hint')}
              </p>
              <Counter id={counterId} text={text} limit={limit} />
            </div>
            {tooLong && (
              <OverflowError id={errorId}>
                {tDocument('cut', { count: textOverflow(text, limit), limit })}
              </OverflowError>
            )}
          </div>
        </>
      )}
      {choosing && changedUnder !== null && (
        <SaveChoice
          changedUnder={changedUnder}
          onKeepMine={onKeepMine}
          onTakeCurrent={() => {
            setComparing(false);
            onTakeCurrent();
          }}
          onCompare={() => setComparing(true)}
          compareRef={compareRef}
          saving={saving}
        />
      )}
      {error !== null && <FormError>{error}</FormError>}
      <div className="bg-sidebar sticky bottom-0 mt-auto flex min-h-7 flex-wrap items-center justify-between gap-2 py-2">
        <div className={cn(CAPTION, 'text-muted-foreground min-w-0')}>
          {changed && (
            <p className="animate-in fade-in-0 flex items-center gap-1.5 duration-(--duration-fast)">
              <span
                aria-hidden
                className="bg-muted-foreground size-1.5 shrink-0 rounded-full"
              />
              {t('changed')}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="max-md:h-9"
            disabled={saving}
            onClick={onCancel}
          >
            {tDocument('cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            className="aria-disabled:opacity-50 max-md:h-9"
            aria-disabled={!changed || undefined}
            aria-busy={saving || undefined}
            onClick={save}
          >
            {saving && <LoaderCircle className="animate-spin" aria-hidden />}
            {saving ? tCommon('saving') : t('save')}
          </Button>
        </div>
      </div>
    </div>
  );
}

export type InstructionFieldProps =
  CardVariantProps | OrganisationVariantProps | DocumentVariantProps;

/**
 * One long text with a counter of the characters left to its limit (instruction-field.md): the organization variant
 * in the panel, the card variant in the card of a personal instruction, the document variant in a document's tab.
 */
export function InstructionField(props: InstructionFieldProps) {
  if (props.variant === 'card') return <CardField {...props} />;
  if (props.variant === 'document') return <DocumentField {...props} />;
  return <OrganisationField {...props} />;
}
