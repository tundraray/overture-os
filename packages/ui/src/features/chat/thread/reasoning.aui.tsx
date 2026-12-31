'use client';

import {
  useScrollLock,
  type ReasoningMessagePartComponent,
} from '@assistant-ui/react';
import { BrainIcon } from 'lucide-react';
import {
  createContext,
  memo,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useTranslations } from 'use-intl';

import {
  CollapsibleRoot as Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '../../../collapsible-root';
import { TIMELINE_ROW_CLASS, TimelineChevron } from '../../../timeline-row';
import { useIsomorphicLayoutEffect } from '../../../use-isomorphic-layout-effect';
import { useSecondsSince } from '../../../use-seconds-since';
import { cn } from '../../../utils';
import { MarkdownText } from '../content/markdown-text';

/** The row disclosure (foundations, Motion: 200 ms). */
const ANIMATION_DURATION = 200;

const ReasoningPreviewContext = createContext(false);

/**
 * The disclosure of the reasoning: held open with a bottom-pinned live preview while it streams, closed after it; the
 * first press takes over for good. The thread's scroll is locked while the disclosure animates.
 */
export function ReasoningRoot({
  streaming,
  children,
}: {
  streaming: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const lockScroll = useScrollLock(ref, ANIMATION_DURATION);
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const isOpen = userOpen ?? streaming;

  const prevStreamingRef = useRef(streaming);

  useIsomorphicLayoutEffect(() => {
    if (prevStreamingRef.current === streaming) return;

    prevStreamingRef.current = streaming;
    if (userOpen === null) lockScroll();
  }, [streaming, userOpen, lockScroll]);

  return (
    <Collapsible
      ref={ref}
      data-slot="reasoning-root"
      open={isOpen}
      onOpenChange={(open) => {
        lockScroll();
        setUserOpen(open);
      }}
      className="w-full"
    >
      <ReasoningPreviewContext.Provider value={streaming && isOpen}>
        {children}
      </ReasoningPreviewContext.Provider>
    </Collapsible>
  );
}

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

const ReasoningImpl: ReasoningMessagePartComponent = () => <MarkdownText />;

export const Reasoning = memo(ReasoningImpl);
Reasoning.displayName = 'Reasoning';
