'use client';

import { ArrowRight, Info, LoaderCircle } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import { CAPTION } from '../../documents/form-parts';
import type { SelfLearningFieldProps } from '../../lib/shell/shell-slots';
import { ShellLink } from '../../shell-link';
import { Switch } from '../../switch';
import { cn } from '../../utils';

/**
 * "Self-learning" on the deep agent's card (deep-agents UXRD DA-13; self-learning UXRD, MC-1): the switch saves
 * at once. While the save runs it stands in its new position, unavailable, with `LoaderCircle`; a refusal moves
 * it back and shows MC-26 under it. The «kept» note follows a switch-off made here. The hint and the note are the
 * switch's description, not alerts.
 */
export function SelfLearningField({
  checked,
  onSave,
  memoryHref,
}: SelfLearningFieldProps) {
  const id = useId();
  const t = useTranslations('library');
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;
  const noteId = `${id}-note`;
  const errorId = `${id}-error`;
  const [target, setTarget] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const [turnedOff, setTurnedOff] = useState(false);
  const saving = target !== null;
  const shown = target ?? checked;
  const kept = turnedOff && !shown;

  async function save(next: boolean): Promise<void> {
    setFailed(false);
    setTarget(next);
    try {
      await onSave(next);
      setTurnedOff(!next);
    } catch {
      // `recordAction` has logged the refusal; the switch goes back and MC-26 names the failure.
      setFailed(true);
    } finally {
      setTarget(null);
    }
  }

  const describedBy = [hintId, kept ? noteId : null, failed ? errorId : null]
    .filter((part) => part !== null)
    .join(' ');

  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex w-fit items-center gap-2 touch:min-h-10">
        <Switch
          checked={shown}
          disabled={saving}
          aria-labelledby={labelId}
          aria-describedby={describedBy}
          onCheckedChange={(next) => void save(next)}
          className="touch:after:-inset-3"
        />
        <span
          id={labelId}
          className={cn(
            'text-foreground text-ui font-medium',
            saving && 'opacity-50',
          )}
        >
          {t('fields.selfLearning')}
        </span>
        {saving && (
          <LoaderCircle
            aria-hidden
            className="text-muted-foreground size-3.5 animate-spin"
          />
        )}
      </label>
      <p id={hintId} className={cn(CAPTION, 'text-muted-foreground')}>
        {t('selfLearning.hint')}
      </p>
      {kept && (
        <p
          id={noteId}
          className={cn(CAPTION, 'text-foreground flex items-start gap-1.5')}
        >
          <Info aria-hidden className="text-info mt-px size-3.5 shrink-0" />
          {t('selfLearning.kept')}
        </p>
      )}
      {failed && (
        <p
          id={errorId}
          role="alert"
          className={cn(CAPTION, 'text-destructive')}
        >
          {t('card.saveFailed')}
        </p>
      )}
      {memoryHref !== null && (
        <ShellLink
          href={memoryHref}
          className="text-primary inline-flex w-fit items-center gap-1 rounded-sm text-ui font-medium underline-offset-4 hover:underline touch:min-h-10"
        >
          {t('memory.entry')}
          <ArrowRight aria-hidden className="size-3.5" />
        </ShellLink>
      )}
    </div>
  );
}
