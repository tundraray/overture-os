'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { LoaderCircleIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';
import { describeApiError, userApi } from '@overture-os/client';
import { useAppPlatform, useLogger } from '../../app-platform';
import { useSidebar } from '../../sidebar';
import { Button } from '../../button';
import { DialogPopup } from '../../dialog';
import { cn } from '../../utils';
import { useShellActions } from '../../lib/shell/shell-actions';
import { useShellServices } from '../../lib/shell/shell-services';
import type { TourStepName } from '../../lib/shell/tour-step';
import { deviceLine, useBrowserTraits } from '../account/device-line';
import { useShellDialog } from './shell-actions-provider';
import { TOUR_STEPS, tourOpensItself, visibleAnchor } from './tour-steps';

/** Frames a step's element may be missing before the tour moves on: a re-render may replace it for a moment. */
const MISSING_FRAMES = 10;
/** tour-hint.md: the card's width, its gap to the cutout, the cutout's padding and the card's distance to the window's edge. */
const CARD_WIDTH = 320;
const CARD_GAP = 12;
const CUTOUT_PAD = 4;
const EDGE = 8;

/**
 * KD-2, KD-6: mounted once in the shell. It opens the tour by itself once per load for a user the rule admits,
 * only while no shell window is open, else after it closes (Invariants 1, 2); the palette opens it through `openTour`.
 * The first close of a tour that opened by itself marks it in the store at once and saves it; a failed save is logged
 * and the tour opens again only after a reload (Invariant 3, DC-4). A tour from the palette sends nothing (DC-3).
 */
export function Tour() {
  const logger = useLogger();
  const dialog = useShellDialog();
  const { openTour, closeShellDialog } = useShellActions();
  const { currentUser } = useShellServices();
  const user = useStore(currentUser, (state) => state.user);
  const decided = useRef(false);
  const waiting = useRef(false);
  const auto = useRef(false);

  useEffect(() => {
    // The tour can close without `onClose` (a palette command opens another window): its own opening ends with it.
    if (dialog !== 'tour') auto.current = false;
    if (user === null) return;
    if (!decided.current) {
      decided.current = true;
      waiting.current = tourOpensItself(user);
    }
    if (!waiting.current || dialog !== null) return;
    waiting.current = false;
    auto.current = true;
    logger.info('tour: opened by itself', { userId: user.id });
    openTour();
  }, [user, dialog, openTour, logger]);

  if (dialog !== 'tour') return null;

  const close = (): void => {
    closeShellDialog();
    if (!auto.current) return;
    auto.current = false;
    currentUser.setTourDone();
    userApi.saveTourDone().then(
      () => logger.info('tour: done saved'),
      (error: unknown) =>
        logger.error('tour: done save failed', describeApiError(error)),
    );
  };

  return <TourHint onClose={close} />;
}

/** Whether the browser was asked from the last step, and how it answered. */
type AskState = 'idle' | 'asking' | 'answered' | 'refused';

/**
 * TO-01, TO-02: the darkened screen with the step's element in a cutout and the card beside it. The steps are those
 * whose elements are on screen when the tour opens, which the counter counts (D-23); a step whose element is gone is
 * skipped, and with none left the tour closes as after "Done".
 */
function TourHint({ onClose }: { onClose: () => void }) {
  const logger = useLogger();
  const t = useTranslations('shell.tour');
  const { isMobile } = useSidebar();
  const [steps, setSteps] = useState<readonly TourStepName[] | null>(null);
  const [index, setIndex] = useState(0);
  const [target, setTarget] = useState<Target | null>(null);
  const [cardHeight, setCardHeight] = useState(0);
  const [ask, setAsk] = useState<AskState>('idle');
  const primaryRef = useRef<HTMLButtonElement>(null);
  const counterId = useId();
  const titleId = useId();
  const textId = useId();
  const step = steps?.[index];

  // The steps on screen in the frame after the tour opens.
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      setSteps(TOUR_STEPS.filter((name) => visibleAnchor(name) !== null)),
    );
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (steps !== null && step === undefined) onClose();
  }, [steps, step, onClose]);

  // The cutout follows the element; an element gone from the screen moves the tour on.
  useEffect(() => {
    if (step === undefined) return;
    let missing = 0;
    let last = '';
    let frame = 0;
    const track = (): void => {
      const element = visibleAnchor(step);
      if (element === null) {
        missing += 1;
        if (missing >= MISSING_FRAMES) {
          setIndex((current) => current + 1);
          return;
        }
      } else {
        missing = 0;
        const rect = element.getBoundingClientRect();
        const side = cardSide(step, element);
        const key = `${side} ${rect.left} ${rect.top} ${rect.width} ${rect.height}`;
        if (key !== last) {
          last = key;
          setTarget({ box: rect, side });
        }
      }
      frame = requestAnimationFrame(track);
    };
    frame = requestAnimationFrame(track);
    return () => cancelAnimationFrame(frame);
  }, [step]);

  // The card's height places it above the composer and keeps it inside the window.
  const measureCard = useCallback((card: HTMLDivElement | null) => {
    if (card === null) return;
    const observer = new ResizeObserver(() => setCardHeight(card.offsetHeight));
    observer.observe(card);
    return () => observer.disconnect();
  }, []);

  // The main button keeps the focus from step to step (tour-hint.md, Accessibility).
  useEffect(() => {
    primaryRef.current?.focus();
  }, [index]);

  const device = useNotificationsDevice();
  const { canEnableNotifications } = useAppPlatform();
  if (steps === null || step === undefined || target === null) return null;

  const { box, side } = target;
  const place = cardPlace(side, box, cardHeight);
  const isLast = index === steps.length - 1;
  const asking = ask === 'asking';
  const aboutNotifications = step === 'notifications';
  const offersNotifications = canEnableNotifications && aboutNotifications;
  const canEnable =
    offersNotifications && ask === 'idle' && device.line === 'default';

  /** The next step whose element is on screen now; none — the tour closes. */
  const next = (): void => {
    const following = steps.findIndex(
      (name, position) => position > index && visibleAnchor(name) !== null,
    );
    if (following === -1) onClose();
    else setIndex(following);
  };

  const enable = async (): Promise<void> => {
    setAsk('asking');
    try {
      const answer = await device.ask();
      logger.info('tour: notifications answered', { answer });
      setAsk(answer === 'granted' ? 'answered' : 'refused');
    } catch (error) {
      // Not the browser's answer: no refusal line, the button stays to try again.
      logger.error('tour: notifications request failed', { error });
      setAsk('idle');
    }
  };

  return (
    <DialogPrimitive.Root
      open
      disablePointerDismissal
      onOpenChange={(open) => {
        // Esc is "Skip" (D-22); while the browser is being asked the buttons and Esc wait.
        if (!open && !asking) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="fixed inset-0 z-50" />
        <div
          aria-hidden
          className="pointer-events-none fixed z-50 rounded-md shadow-[0_0_0_200vmax_rgb(0_0_0/0.4)] ring-2 ring-primary transition-all duration-(--duration-panel) ease-panel motion-reduce:transition-none"
          style={{
            left: box.left - CUTOUT_PAD,
            top: box.top - CUTOUT_PAD,
            width: box.width + CUTOUT_PAD * 2,
            height: box.height + CUTOUT_PAD * 2,
          }}
        />
        <DialogPopup
          ref={measureCard}
          initialFocus={primaryRef}
          aria-labelledby={titleId}
          aria-describedby={`${counterId} ${textId}`}
          style={isMobile ? undefined : { left: place.left, top: place.top }}
          className={cn(
            'fixed z-50 flex flex-col rounded-lg border bg-popover p-4 text-popover-foreground shadow-lg duration-(--duration-normal) ease-out outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none',
            isMobile
              ? cn(
                  'inset-x-4',
                  box.top + box.height / 2 > window.innerHeight / 2
                    ? 'top-[calc(var(--chrome-height)+0.5rem)]'
                    : 'bottom-[max(1rem,env(safe-area-inset-bottom))]',
                )
              : 'w-80 transition-[left,top] duration-(--duration-panel) ease-panel motion-reduce:transition-none',
          )}
        >
          {!isMobile && (
            <Arrow side={side} box={box} place={place} height={cardHeight} />
          )}
          <p
            id={counterId}
            className="text-caption text-muted-foreground tabular-nums"
          >
            {t('counter', { n: index + 1, total: steps.length })}
          </p>
          <DialogPrimitive.Title
            id={titleId}
            className="mt-1 text-heading font-semibold"
          >
            {t(`steps.${step}.title`)}
          </DialogPrimitive.Title>
          <p id={textId} className="mt-1 text-body">
            {t(
              aboutNotifications && !canEnableNotifications
                ? 'windowsNotificationsText'
                : `steps.${step}.text`,
            )}
          </p>
          {offersNotifications && !canEnable && !asking && (
            <DeviceStatus line={device.line} refused={ask === 'refused'} />
          )}
          <div className="mt-4 flex items-center justify-between gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="max-md:h-9"
              disabled={asking}
              onClick={onClose}
            >
              {t('skip')}
            </Button>
            <Button
              ref={primaryRef}
              size="sm"
              className="max-md:h-9"
              disabled={asking}
              focusableWhenDisabled
              aria-describedby={`${counterId} ${titleId} ${textId}`}
              onClick={() => {
                if (canEnable) void enable();
                else if (isLast) onClose();
                else next();
              }}
            >
              {asking && (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              )}
              {asking
                ? t('enabling')
                : canEnable
                  ? t('enable')
                  : isLast
                    ? t('done')
                    : t('next')}
            </Button>
          </div>
        </DialogPopup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/**
 * KD-7: the device of the "Notifications" step as the "Notifications" section of "My access" reads it, and the store's `ask()` — without
 * the hook's toast: the tour shows the answer as a line (TO-02).
 */
function useNotificationsDevice() {
  const { notifications } = useShellServices();
  const permission = useStore(notifications, (state) => state.permission);
  const pushSupported = useStore(notifications, (state) => state.pushSupported);
  const device = useStore(notifications, (state) => state.device);
  const browser = useBrowserTraits();
  return {
    line: deviceLine({ permission, pushSupported, device, browser }),
    ask: notifications.ask,
  };
}

/**
 * TO-02, the line under the text: a refusal from the tour's button is live-feed MC-3, announced as an alert; any other
 * state is the device line of the section (attention-push MC-1, MC-3, MC-4, live-feed MC-6) or the iPhone hint.
 */
function DeviceStatus({
  line,
  refused,
}: {
  line: ReturnType<typeof deviceLine>;
  refused: boolean;
}) {
  const t = useTranslations('shell');
  const tSection = useTranslations('account.notifications');
  if (refused)
    return (
      <p role="alert" className="mt-3 text-caption text-destructive">
        {t('notifications.denied')}
      </p>
    );
  if (line === 'default') return null;
  return (
    <p role="status" className="mt-3 text-caption text-muted-foreground">
      {line === 'appleHint'
        ? t('tour.appleHint')
        : line === 'connected' ||
            line === 'connecting' ||
            line === 'failed' ||
            line === 'tabOnly'
          ? tSection(`device.${line}`)
          : tSection(`browser.${line}`)}
    </p>
  );
}

/** The card's side of the cutout (tour-hint.md): right of the rail and the sidebar, above the composer, below the chrome row. */
type CardSide = 'right' | 'above' | 'below';

/** The step's element on screen and the card's side of it. */
type Target = { box: DOMRect; side: CardSide };

/** The row the element stands in decides the side: the header is the chrome row, whichever step stands there. */
function cardSide(step: TourStepName, element: HTMLElement): CardSide {
  if (step === 'composer-add') return 'above';
  return element.closest('header') === null ? 'right' : 'below';
}

type CardPlace = { left: number; top: number };

/** Where the card stands on its side, kept inside the window. */
function cardPlace(side: CardSide, box: DOMRect, height: number): CardPlace {
  const centerX = box.left + box.width / 2;
  const centerY = box.top + box.height / 2;
  const maxLeft = window.innerWidth - EDGE - CARD_WIDTH;
  const maxTop = window.innerHeight - EDGE - height;
  const clamp = (value: number, max: number): number =>
    Math.max(EDGE, Math.min(value, max));
  const reach = CUTOUT_PAD + CARD_GAP;
  switch (side) {
    case 'above':
      return {
        left: clamp(centerX - CARD_WIDTH / 2, maxLeft),
        top: clamp(box.top - reach - height, maxTop),
      };
    case 'below':
      return {
        left: clamp(centerX - CARD_WIDTH / 2, maxLeft),
        top: clamp(box.bottom + reach, maxTop),
      };
    case 'right':
      return {
        left: clamp(box.right + reach, maxLeft),
        top: clamp(centerY - height / 2, maxTop),
      };
  }
}

/** Keeps the arrow off the card's rounded corners. */
const ARROW_INSET = 12;

/** The arrow on the card's side that faces the cutout, pointing at its middle. */
function Arrow({
  side,
  box,
  place,
  height,
}: {
  side: CardSide;
  box: DOMRect;
  place: CardPlace;
  height: number;
}) {
  const base =
    'pointer-events-none absolute size-2.5 -translate-x-1/2 rotate-45 border-border bg-popover';
  if (side !== 'right') {
    const left = Math.max(
      ARROW_INSET,
      Math.min(box.left + box.width / 2 - place.left, CARD_WIDTH - ARROW_INSET),
    );
    return (
      <span
        aria-hidden
        className={cn(
          base,
          side === 'above'
            ? '-bottom-1.5 border-r border-b'
            : '-top-1.5 border-t border-l',
        )}
        style={{ left }}
      />
    );
  }
  const top = Math.max(
    ARROW_INSET,
    Math.min(box.top + box.height / 2 - place.top, height - ARROW_INSET),
  );
  return (
    <span
      aria-hidden
      className={cn(base, 'left-0 -translate-y-1/2 border-b border-l')}
      style={{ top }}
    />
  );
}
