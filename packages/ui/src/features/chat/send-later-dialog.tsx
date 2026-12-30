'use client';

import { useAui } from '@assistant-ui/react';
import { LoaderCircleIcon } from 'lucide-react';
import { useId, useRef, useState, type RefObject } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import { screenOf, type FeedStore, type SeedTarget } from '@overture-os/client';

import { Button } from '../../button';
import { delayRefusedText, isSendAtPassed } from '../../delayed-errors';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../dialog';
import { formatComingTime, formatListTime } from '../../formats';
import { useShellServices } from '../../lib/shell/shell-services';
import { OnceFields } from '../../once-fields';
import {
  customTerm,
  defaultOnce,
  isoWithOffset,
  presetTerms,
  utcOffset,
  type PresetKey,
} from '../../send-later-terms';
import { cn } from '../../utils';

import { useFeed } from './feed/feed-context';
import { seatTools, takeSeat } from './feed/use-feed-runtime';

type SendLaterDialogProps = {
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
  const feed = useFeed();
  const t = useTranslations('chat.sendLater');
  const firstTerm = useRef<HTMLButtonElement>(null);
  if (!feed) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        initialFocus={firstTerm}
        finalFocus={finalFocus}
        className="sm:max-w-110"
      >
        <DialogHeader>
          <DialogTitle className="text-heading font-semibold">
            {t('title')}
          </DialogTitle>
        </DialogHeader>
        <SendLaterBody
          firstTerm={firstTerm}
          feed={feed}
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
  feed,
  target,
  onClose,
}: {
  firstTerm: RefObject<HTMLButtonElement | null>;
  feed: FeedStore;
  target: SeedTarget;
  onClose: () => void;
}) {
  const { composerSeed, announcer, panel } = useShellServices();
  const aui = useAui();
  const seat = { composerSeed, target };
  const t = useTranslations('chat');
  const tFormats = useTranslations('formats');
  const tErrors = useTranslations('schedules.errors');
  const format = useFormatter();
  const [now] = useState(() => new Date());
  const [once, setOnce] = useState(() => defaultOnce(now));
  const [fieldError, setFieldError] = useState<'past' | 'time' | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const errorId = useId();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const schedule = async (sendAt: string): Promise<void> => {
    const { files, pills } = composerSeed.getState();
    await feed.delay({
      sendAt,
      text: aui.composer.getState().text.trim(),
      tools: seatTools(seat),
      files: (files.get(target) ?? []).flatMap((tile) =>
        tile.status === 'uploaded' ? [tile.summary] : [],
      ),
      pills: pills.get(target) ?? [],
      screen: screenOf(panel.getState(), target),
    });
    takeSeat(seat);
    composerSeed.takeFiles(target);
    aui.composer.setText('');
  };

  const delay = async (key: Exclude<Pending, null>, at: Date) => {
    setPending(key);
    setRefused(null);
    setFieldError(null);
    try {
      await schedule(isoWithOffset(at));
    } catch (error) {
      // Logged by the store's command wrapper.
      setPending(null);
      if (isSendAtPassed(error)) setFieldError('past');
      else setRefused(delayRefusedText(t, error, seatTools(seat)));
      return;
    }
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
            <span
              className={cn(
                'text-caption',
                'text-muted-foreground tabular-nums',
              )}
            >
              {formatListTime(format, at, now)}
            </span>
          </Button>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-foreground text-ui font-medium">
          {t('sendLater.custom')}
        </span>
        <p className={cn('text-caption', 'text-muted-foreground')}>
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
          <p id={errorId} className={cn('text-caption', 'text-destructive')}>
            {fieldError === 'past' ? t('sendLater.past') : tErrors('time')}
          </p>
        )}
      </div>
      {refused !== null && (
        <p role="alert" className={cn('text-caption', 'text-destructive')}>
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
