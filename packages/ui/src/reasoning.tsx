'use client';

import { cn } from './utils';
import { TIMELINE_ROW_CLASS, TimelineChevron } from './timeline-row';
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useIsomorphicLayoutEffect } from './use-isomorphic-layout-effect';
import { useSecondsSince } from './use-seconds-since';
import { BrainIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import {
  CollapsibleRoot as Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from './collapsible-root';

/** The row disclosure (foundations, Motion: 200 ms). */
export const ANIMATION_DURATION = 200;

const ReasoningPreviewContext = createContext(false);

export type ReasoningRootProps = Omit<
  React.ComponentProps<typeof Collapsible>,
  'open' | 'onOpenChange'
> & {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  defaultOpen?: boolean;
  /**
   * Whether the reasoning is currently streaming. While `true` the
   * disclosure is held open with a bottom-pinned live preview; when
   * streaming ends it returns to `defaultOpen`, and the first manual
   * toggle takes over the open/close state permanently. The live preview
   * keeps following the newest tokens while the disclosure is open during
   * streaming, even after a manual toggle, and pauses while the reader is
   * scrolled up.
   */
  streaming?: boolean;
  /** Called right before the disclosure animates, on toggle and on streaming transitions. */
  onAnimationStart?: () => void;
};

const ReasoningRoot = forwardRef<
  HTMLDivElement,
  Omit<ReasoningRootProps, 'ref'>
>(function ReasoningRoot(
  {
    className,
    open: controlledOpen,
    onOpenChange: controlledOnOpenChange,
    defaultOpen = false,
    streaming,
    onAnimationStart,
    children,
    ...props
  },
  ref,
) {
  const [initialOpen] = useState(defaultOpen);
  const [userOpen, setUserOpen] = useState<boolean | null>(null);

  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled
    ? controlledOpen
    : (userOpen ?? (streaming || initialOpen));
  const isPreview = streaming === true && isOpen;

  const prevStreamingRef = useRef(streaming);
  useIsomorphicLayoutEffect(() => {
    if (prevStreamingRef.current === streaming) return;
    prevStreamingRef.current = streaming;
    // A streaming transition only animates the panel when the resting state
    // is collapsed; with `defaultOpen` the disclosure stays open across it.
    if (!isControlled && userOpen === null && !initialOpen) {
      onAnimationStart?.();
    }
  }, [streaming, isControlled, userOpen, initialOpen, onAnimationStart]);

  const handleOpenChange = useCallback(
    (open: boolean) => {
      onAnimationStart?.();
      if (!isControlled) {
        setUserOpen(open);
      }
      controlledOnOpenChange?.(open);
    },
    [onAnimationStart, isControlled, controlledOnOpenChange],
  );

  return (
    <Collapsible
      ref={ref}
      data-slot="reasoning-root"
      open={isOpen}
      onOpenChange={handleOpenChange}
      className={cn('w-full', className)}
      {...props}
    >
      <ReasoningPreviewContext.Provider value={isPreview}>
        {children}
      </ReasoningPreviewContext.Provider>
    </Collapsible>
  );
});

function ReasoningFade({
  side = 'bottom',
  className,
  ...props
}: React.ComponentProps<'div'> & { side?: 'top' | 'bottom' }) {
  if (side === 'top') {
    return (
      <div
        data-slot="reasoning-fade"
        className={cn(
          'aui-reasoning-fade pointer-events-none absolute inset-x-0 top-0 z-10 h-8',
          'bg-[linear-gradient(to_bottom,var(--color-background),transparent)]',
          'fade-in-0 animate-in',
          'animation-duration-(--duration-normal)',
          className,
        )}
        {...props}
      />
    );
  }

  return (
    <div
      data-slot="reasoning-fade"
      className={cn(
        'aui-reasoning-fade pointer-events-none absolute inset-x-0 bottom-0 z-10 h-8',
        'bg-[linear-gradient(to_top,var(--color-background),transparent)]',
        'fade-in-0 animate-in',
        'animation-duration-(--duration-normal)',
        className,
      )}
      {...props}
    />
  );
}

function ReasoningTrigger({
  active,
  duration,
  className,
  ...props
}: React.ComponentProps<typeof CollapsibleTrigger> & {
  active?: boolean;
  duration?: number | undefined;
}) {
  const t = useTranslations('chat');

  return (
    <CollapsibleTrigger
      data-slot="reasoning-trigger"
      className={cn(TIMELINE_ROW_CLASS, className)}
      {...props}
    >
      <BrainIcon
        aria-hidden
        data-slot="reasoning-trigger-icon"
        className="size-3.5 shrink-0"
      />
      <span
        data-slot="reasoning-trigger-label"
        className={cn('min-w-0 truncate tabular-nums', active && 'shimmer')}
      >
        {duration
          ? t('reasoningWithDuration', { seconds: duration })
          : t('reasoning')}
      </span>
      <TimelineChevron />
    </CollapsibleTrigger>
  );
}

function ReasoningContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof CollapsibleContent>) {
  const isPreview = useContext(ReasoningPreviewContext);

  return (
    <CollapsibleContent
      data-slot="reasoning-content"
      className={cn(
        'text-muted-foreground relative overflow-hidden text-ui',
        'group/collapsible-content ease-(--ease-out)',
        'data-closed:animate-collapsible-up',
        'data-open:animate-collapsible-down',
        'data-closed:fill-mode-forwards',
        'data-closed:pointer-events-none',
        '[--tw-duration:var(--duration-normal)]',
        className,
      )}
      {...props}
    >
      <ReasoningFade side="top" />
      {children}
      {isPreview ? <ReasoningFade /> : null}
    </CollapsibleContent>
  );
}

function ReasoningText({
  className,
  children,
  ...props
}: React.ComponentProps<'div'>) {
  const isPreview = useContext(ReasoningPreviewContext);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isPreview) return;
    const scrollEl = scrollRef.current;
    const contentEl = contentRef.current;
    if (!scrollEl || !contentEl) return;

    let pinned = true;
    let lastScrollTop = scrollEl.scrollTop;
    let lastScrollHeight = scrollEl.scrollHeight;
    const isAtBottom = () =>
      Math.abs(
        scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight,
      ) <= 1 || scrollEl.scrollHeight <= scrollEl.clientHeight;

    const pin = () => {
      if (!pinned) return;
      scrollEl.scrollTop = scrollEl.scrollHeight;
    };
    // A pin's own scroll event can arrive after new content grew the scroll
    // height and read as "not at bottom"; only an upward move at unchanged
    // scroll height is user intent.
    const onScroll = () => {
      if (isAtBottom()) {
        pinned = true;
      } else if (
        scrollEl.scrollTop < lastScrollTop &&
        scrollEl.scrollHeight === lastScrollHeight
      ) {
        pinned = false;
      }
      lastScrollTop = scrollEl.scrollTop;
      lastScrollHeight = scrollEl.scrollHeight;
    };

    pin();
    scrollEl.addEventListener('scroll', onScroll);
    const observer = new ResizeObserver(pin);
    observer.observe(contentEl);
    return () => {
      scrollEl.removeEventListener('scroll', onScroll);
      observer.disconnect();
    };
  }, [isPreview]);

  return (
    <div
      ref={scrollRef}
      data-slot="reasoning-text"
      className={cn(
        'relative z-0 max-h-64 overflow-y-auto py-1 text-ui text-pretty',
        className,
      )}
      {...props}
    >
      <div ref={contentRef} className="guide-line space-y-2 pe-2">
        {children}
      </div>
    </div>
  );
}

export { ReasoningRoot };

function LiveReasoningTrigger({ startedAt }: { startedAt: number }) {
  return <ReasoningTrigger active duration={useSecondsSince(startedAt)} />;
}

export function ReasoningBody({
  streaming,
  timing,
  children,
}: {
  streaming: boolean;
  timing?: { startedAt: number; completedAt?: number };
  children: React.ReactNode;
}) {
  const duration =
    timing?.completedAt === undefined
      ? undefined
      : Math.round((timing.completedAt - timing.startedAt) / 1000);
  return (
    <>
      {streaming && timing && timing.completedAt === undefined ? (
        <LiveReasoningTrigger startedAt={timing.startedAt} />
      ) : (
        <ReasoningTrigger active={streaming} duration={duration} />
      )}
      <ReasoningContent aria-busy={streaming}>
        <ReasoningText>{children}</ReasoningText>
      </ReasoningContent>
    </>
  );
}
