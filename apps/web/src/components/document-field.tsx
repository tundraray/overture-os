'use client';

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { isSaveShortcut } from '@/lib/keyboard-shortcuts';
import { flushSync } from 'react-dom';
import { useTranslations } from 'next-intl';
import { RadioGroup as RadioGroupPrimitive } from '@base-ui/react/radio-group';
import { Radio as RadioPrimitive } from '@base-ui/react/radio';
import { Info, LoaderCircle } from 'lucide-react';
import { CAPTION, FormChoice, FormError } from '@/components/admin-form';
import {
  Counter,
  OverflowError,
  textOverflow,
} from '@/components/instruction-field';
import { diffTextLines } from '@/components/line-diff';
import { TextDiff } from '@/components/text-diff';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

type DocumentMode = 'edit' | 'preview';

/** Who changed the saved text under the edit, when, and the text it is now. */
type ChangedUnder = { who: string; at: string; text: string };

export type DocumentVariantProps = {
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
    'text-muted-foreground hover:text-foreground data-checked:bg-background data-checked:text-foreground data-checked:shadow-xs inline-flex h-full items-center rounded-md px-3 text-ui font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring';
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
 * «Take current» and «Show difference», which puts the comparison in place of the field and is gone while it is
 * there — «Back to editing» returns the field.
 */
function SaveChoice({
  changedUnder,
  onKeepMine,
  onTakeCurrent,
  comparing,
  onCompare,
  compareRef,
  saving,
}: {
  changedUnder: ChangedUnder;
  onKeepMine: () => void;
  onTakeCurrent: () => void;
  comparing: boolean;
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
      {!comparing && (
        <Button
          ref={compareRef}
          type="button"
          variant="ghost"
          size="sm"
          className="max-md:h-9"
          onClick={onCompare}
        >
          {t('showDifference')}
        </Button>
      )}
    </FormChoice>
  );
}

/**
 * The document variant (instruction-field.md; document-coediting DE-02, DE-04): a controlled field without its own
 * read or leave hold — the text, the caret and the mode live in the edit draft (design-web.md KD-1, KD-6).
 */
export function DocumentField({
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
  const comparisonText = comparison?.text ?? null;
  const comparisonDiff = useMemo(
    () =>
      comparisonText === null ? undefined : diffTextLines(comparisonText, text),
    [comparisonText, text],
  );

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
    if (!isSaveShortcut(event)) return;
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
          diff={comparisonDiff}
          title={tDocument('compareTitle')}
          back={{
            label: tDocument('backToEditing'),
            onBack: () => {
              // The button comes back with the field: it is drawn before focus returns to it.
              flushSync(() => setComparing(false));
              compareRef.current?.focus();
            },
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
                className="min-h-[calc(6*26px+18px)] text-reading"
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
          comparing={comparing}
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
