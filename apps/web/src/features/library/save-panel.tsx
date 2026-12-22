'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { LoaderCircle, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { CAPTION } from '@/components/admin-form';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { RecordFormStatus } from './use-record-form';

/** "Saved" stays this long, then the state line is empty (record-editor.md, States). */
const SAVED_SHOWN_MS = 4000;

/** A control that stays in the Tab order while unavailable (`aria-disabled`, record-editor.md, States). */
const unavailable = (
  event: MouseEvent<HTMLButtonElement>,
  off: boolean,
): boolean => {
  if (off) event.preventDefault();
  return off;
};

export type SavePanelProps = {
  /** The editor's form: the panel stands in the page container's footer, outside the form's box. */
  form: string;
  status: RecordFormStatus;
  /** A new record: "Create" instead of "Save". */
  isNew: boolean;
  /** A script is under edit: the panel says to finish it first and does not save. */
  scriptOpen: boolean;
  /**
   * The next step in place of the save buttons after a save: "Use in chat", or "To the plugin “{plugin}”" on a
   * plugin's record; `null` — the record has none.
   */
  nextStep: { label: string; run: () => void } | null;
  onDiscard: () => void;
  /** A new system record (deep-agents DA-14): "Cancel" in place of "Discard changes" leaves the page. */
  onCancel?: () => void;
  /** The button that takes the focus after a save. */
  nextStepRef: Ref<HTMLButtonElement>;
};

/**
 * Part 10 of record-editor.md: the bottom panel of the page container. The state on the left (a dot only
 * below 768 px), "Discard changes" and "Save" (a submit of the form) on the right; after a save,
 * the next step takes their place. The panel keeps its height when its state changes.
 */
export function SavePanel({
  form,
  status,
  isNew,
  scriptOpen,
  nextStep,
  onDiscard,
  onCancel,
  nextStepRef,
}: SavePanelProps) {
  const t = useTranslations('library');
  const tCommon = useTranslations('common');
  const savedShown = useSavedShown(status);
  const saving = status === 'saving';
  const changed = status === 'changed' || status === 'conflict';
  const saveOff = saving || scriptOpen || !changed;
  const reasonId = useId();
  const nextStepShown = status === 'saved' && nextStep !== null && !scriptOpen;

  return (
    <div
      role="region"
      aria-label={t('editor.panel.region')}
      className="flex min-h-12 items-center justify-between gap-2 border-t border-border py-2"
    >
      <p
        key={`${status}-${savedShown}`}
        className={cn(
          CAPTION,
          'flex min-w-0 items-center gap-2 text-muted-foreground duration-150 animate-in fade-in-0',
        )}
      >
        {changed && (
          <>
            <span
              aria-hidden
              className="size-1.5 shrink-0 rounded-full bg-muted-foreground"
            />
            {!scriptOpen && (
              <span className="max-md:sr-only">
                {t('editor.panel.changed')}
              </span>
            )}
          </>
        )}
        {scriptOpen && (
          <span id={reasonId}>{t('editor.panel.scriptOpen')}</span>
        )}
        {saving && (
          <>
            <LoaderCircle
              aria-hidden
              className="size-3.5 shrink-0 animate-spin"
            />
            {tCommon('saving')}
          </>
        )}
        {status === 'saved' && savedShown && !scriptOpen && tCommon('saved')}
      </p>
      {/* The state text wraps beside the buttons; only the next step's long label gives way itself. */}
      <div
        className={cn(
          'flex items-center justify-end gap-2',
          nextStepShown ? 'min-w-0' : 'shrink-0',
        )}
      >
        {nextStepShown ? (
          <Button
            ref={nextStepRef}
            type="button"
            variant="outline"
            size="sm"
            title={nextStep.label}
            className="min-w-0 max-w-full"
            onClick={nextStep.run}
          >
            {/* A long plugin name gives way inside the button, not the panel's width. */}
            <span className="truncate">{nextStep.label}</span>
          </Button>
        ) : (
          <>
            {onCancel !== undefined && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="aria-disabled:opacity-50"
                aria-disabled={saving}
                onClick={(event) => {
                  if (!unavailable(event, saving)) onCancel();
                }}
              >
                {tCommon('cancel')}
              </Button>
            )}
            {changed && onCancel === undefined && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="aria-disabled:opacity-50"
                aria-disabled={saving}
                onClick={(event) => {
                  if (!unavailable(event, saving)) onDiscard();
                }}
              >
                <span className="max-md:hidden">
                  {t('editor.panel.discard')}
                </span>
                <span className="md:hidden">
                  {t('editor.panel.discardShort')}
                </span>
              </Button>
            )}
            <Button
              type="submit"
              form={form}
              size="sm"
              className="aria-disabled:opacity-50"
              aria-disabled={saveOff}
              aria-describedby={scriptOpen ? reasonId : undefined}
              onClick={(event) => unavailable(event, saveOff)}
            >
              {t(isNew ? 'editor.panel.create' : 'editor.panel.save')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** `true` for four seconds after the panel reaches "Saved". */
function useSavedShown(status: RecordFormStatus): boolean {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (status !== 'saved') return;
    const timer = setTimeout(() => setExpired(true), SAVED_SHOWN_MS);
    return () => {
      clearTimeout(timer);
      setExpired(false);
    };
  }, [status]);
  return status === 'saved' && !expired;
}

export type ConflictBlockProps = {
  /** MC-10 with the fields the saved version changed, or without them when it could not be read. */
  text: ReactNode;
  /** `false` — the saved version was not read, so there is nothing to take. */
  canTakeSaved: boolean;
  /** A script is under edit: "Save my changes" waits for it, as "Save" of the panel below does. */
  scriptOpen: boolean;
  onSaveMine: () => void;
  onTakeSaved: () => void;
};

/** Part 9 of record-editor.md: above the panel; takes the focus when it appears; the typed values stay. */
export function ConflictBlock({
  text,
  canTakeSaved,
  scriptOpen,
  onSaveMine,
  onTakeSaved,
}: ConflictBlockProps) {
  const t = useTranslations('library.editor.panel');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      className="flex items-start gap-2 rounded-md border border-warning-border bg-warning-subtle px-3 py-2 text-ui text-foreground"
    >
      <TriangleAlert
        aria-hidden
        className="mt-0.5 size-4 shrink-0 text-warning"
      />
      <div className="flex min-w-0 flex-col gap-2">
        <p>{text}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            className="aria-disabled:opacity-50"
            aria-disabled={scriptOpen}
            onClick={onSaveMine}
          >
            {t('saveMine')}
          </Button>
          {canTakeSaved && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onTakeSaved}
            >
              {t('takeSaved')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
