'use client';

import { useId, useRef, useState, type RefObject } from 'react';
import { useAui } from '@assistant-ui/react';
import { LoaderCircleIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { CAPTION } from '@/components/admin-form';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatComingTime, formatListTime } from '@/i18n/formats';
import { cn } from '@/lib/utils';
import type { SeedTarget } from '@/features/chat/composer-seed';
import {
  delayRefusedText,
  isSendAtPassed,
} from '@/features/chat/delayed-errors';
import { useFeed } from '@/features/chat/feed/feed-context';
import type { DelayedFieldMessage } from '@/features/chat/feed/feed-store';
import { recordChipOf, takeSeat } from '@/features/chat/feed/use-feed-runtime';
import {
  customTerm,
  isoWithOffset,
  presetTerms,
  type PresetKey,
} from '@/features/chat/send-later-terms';
import { useShellServices } from '@/features/shell/shell-actions';
import {
  OnceFields,
  defaultRuleDraft,
  utcOffset,
} from '@/features/schedules/schedule-rule-field';

/**
 * «Send later» (composer-context LT-01, KD-5, KD-7): the ready terms and a chosen date and time. The dialog reads the
 * field without taking it: a refusal leaves the field as it was; an accepted message empties it as a send does. The body
 * mounts with the open dialog, so each open starts from now.
 */

export type SendLaterDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The conversation whose field the message comes from. */
  target: SeedTarget;
  /** The message field: focus returns there however the dialog closes (UXRD Accessibility «Фокус»). */
  finalFocus: () => HTMLElement | null;
};

export function SendLaterDialog({
  open,
  onOpenChange,
  target,
  finalFocus,
}: SendLaterDialogProps) {
  const t = useTranslations('chat.sendLater');
  const firstTerm = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        initialFocus={firstTerm}
        finalFocus={finalFocus}
        className="sm:max-w-110"
      >
        <DialogHeader>
          <DialogTitle className="text-base leading-6 font-semibold">
            {t('title')}
          </DialogTitle>
        </DialogHeader>
        <SendLaterBody
          firstTerm={firstTerm}
          target={target}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Which button delays the message now: it shows the spinner, the others are unavailable. */
type Pending = PresetKey | 'custom' | null;

function SendLaterBody({
  firstTerm,
  target,
  onClose,
}: {
  firstTerm: RefObject<HTMLButtonElement | null>;
  target: SeedTarget;
  onClose: () => void;
}) {
  const t = useTranslations('chat');
  const tFormats = useTranslations('formats');
  const tErrors = useTranslations('schedules.errors');
  const format = useFormatter();
  const aui = useAui();
  const feed = useFeed();
  const { composerSeed, announcer } = useShellServices();
  const [now] = useState(() => new Date());
  const [once, setOnce] = useState(() => defaultRuleDraft(now).once);
  const [fieldError, setFieldError] = useState<'past' | 'time' | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const errorId = useId();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  /** The field's message as a send would take it; nothing is taken yet. */
  const fieldMessage = (): Omit<DelayedFieldMessage, 'sendAt'> => {
    const seat = { composerSeed, target };
    const { files, pills, plans } = composerSeed.getState();
    return {
      text: aui.composer.getState().text.trim(),
      record: recordChipOf(seat) ?? null,
      plan: plans.has(target),
      files: (files.get(target) ?? []).flatMap((tile) =>
        tile.status === 'uploaded' ? [tile.summary] : [],
      ),
      pills: pills.get(target) ?? [],
    };
  };

  const delay = async (key: Exclude<Pending, null>, at: Date) => {
    if (feed === null) return;
    const message = fieldMessage();
    setPending(key);
    setRefused(null);
    setFieldError(null);
    try {
      await feed.delay({ ...message, sendAt: isoWithOffset(at) });
    } catch (error) {
      // Logged by the store's command wrapper.
      setPending(null);
      if (isSendAtPassed(error)) setFieldError('past');
      else setRefused(delayRefusedText(t, error, message.record));
      return;
    }
    // Emptied as a send empties it (KD-5): chip, pills, tiles, plan mode and text; the saved field goes with them.
    takeSeat({ composerSeed, target });
    composerSeed.takeFiles(target);
    aui.composer.setText('');
    onClose();
    announcer.getState().announce('announce.delayedScheduled', {
      when: formatComingTime(format, tFormats, at),
    });
  };

  const delayCustom = () => {
    const term = customTerm(once, new Date());
    if ('error' in term) {
      setFieldError(term.error);
      return;
    }
    void delay('custom', term.at);
  };

  const busy = pending !== null;
  const spinner = (
    <LoaderCircleIcon aria-hidden className="size-3.5 animate-spin" />
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        {presetTerms(now).map(({ key, at }, index) => (
          <Button
            key={key}
            ref={index === 0 ? firstTerm : undefined}
            type="button"
            variant="outline"
            disabled={busy}
            className="w-full justify-between gap-3 px-3 touch:h-11"
            onClick={() => void delay(key, at)}
          >
            <span className="flex min-w-0 items-center gap-2">
              {pending === key && spinner}
              <span className="truncate">{t(`sendLater.presets.${key}`)}</span>
            </span>
            <span className={cn(CAPTION, 'text-muted-foreground tabular-nums')}>
              {formatListTime(format, at, now)}
            </span>
          </Button>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-foreground text-sm font-medium">
          {t('sendLater.custom')}
        </span>
        <p className={cn(CAPTION, 'text-muted-foreground')}>
          {t('sendLater.zone', { zone, offset: utcOffset(zone) })}
        </p>
        <fieldset disabled={busy} className="contents">
          <OnceFields
            value={once}
            onChange={(next) => {
              setOnce(next);
              setFieldError(null);
            }}
            error={fieldError}
            errorId={errorId}
          />
        </fieldset>
        {fieldError !== null && (
          <p id={errorId} className={cn(CAPTION, 'text-destructive')}>
            {fieldError === 'past' ? t('sendLater.past') : tErrors('time')}
          </p>
        )}
      </div>
      {refused !== null && (
        <p role="alert" className={cn(CAPTION, 'text-destructive')}>
          {refused}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
          {t('sendLater.cancel')}
        </Button>
        <Button type="button" disabled={busy} onClick={delayCustom}>
          {pending === 'custom' && spinner}
          {t('sendLater.submit')}
        </Button>
      </DialogFooter>
    </div>
  );
}
