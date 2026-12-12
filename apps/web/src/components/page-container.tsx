'use client';

import {
  createContext,
  useContext,
  useState,
  type ReactNode,
  type UIEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

/** `full` — the whole width of the content card: «Задачи» as a board, six columns side by side (tracker-extras KD-3). */
export type PageVariant = 'narrow' | 'wide' | 'full';

const COLUMN_WIDTH: Record<PageVariant, string> = {
  narrow: 'max-w-(--column-narrow)',
  wide: 'max-w-(--column-wide)',
  full: 'max-w-none',
};

/** The screen column: centred in the content card, 20 px gutters, 16 px on a narrow screen (page-container, Anatomy 2). The feed takes it too. */
export function pageColumn(variant: PageVariant): string {
  return cn('mx-auto w-full px-(--column-gutter)', COLUMN_WIDTH[variant]);
}

/** Whether a scroller has left its top, for the fade under the header (page-container, States → Scrolled). */
export function useScrolled(): {
  scrolled: boolean;
  onScroll: (event: UIEvent<HTMLElement>) => void;
} {
  const [scrolled, setScrolled] = useState(false);
  return {
    scrolled,
    onScroll: (event) => setScrolled(event.currentTarget.scrollTop > 0),
  };
}

/**
 * The 24 px fade at the top of the content card, shown once the content is scrolled. Below 768 px the header
 * draws its own line over the page instead (page-container, Variants & Sizes).
 */
export function PageFade({ visible }: { visible: boolean }) {
  return (
    <div
      aria-hidden
      data-visible={visible ? '' : undefined}
      className="from-background pointer-events-none absolute inset-x-0 top-0 z-10 h-6 bg-linear-to-b to-transparent opacity-0 transition-opacity duration-(--duration-fast) data-visible:opacity-100 max-md:hidden"
    />
  );
}

const FooterSlotContext = createContext<HTMLElement | null>(null);

type PageContainerProps = {
  variant: PageVariant;
  children: ReactNode;
};

/**
 * The column of every screen but the feed (page-container.md, KD-5): it owns the scroller, the gutters, the gap
 * under the header, the fade on scroll and the bottom panel a descendant fills through `PageFooter`.
 */
export function PageContainer({ variant, children }: PageContainerProps) {
  const { scrolled, onScroll } = useScrolled();
  const [footerSlot, setFooterSlot] = useState<HTMLElement | null>(null);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative flex min-h-0 flex-1 flex-col">
        <PageFade visible={scrolled} />
        <div
          data-slot="page-scroller"
          onScroll={onScroll}
          // The gutter is kept like the feed's always-shown scrollbar, so the column does not shift between screens.
          // Below 768 px the header lies over the page: the column starts under it (`--page-top`, HD-01).
          className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable] max-md:pt-(--page-top,0px)"
        >
          <div
            className={cn(
              pageColumn(variant),
              '@container flex min-h-full flex-col gap-6 pt-2 pb-8',
            )}
          >
            <FooterSlotContext.Provider value={footerSlot}>
              {children}
            </FooterSlotContext.Provider>
          </div>
        </div>
      </div>
      {/* Hidden while no `PageFooter` fills it; the fade above the panel is its `before`. */}
      <div className="bg-background before:from-background relative shrink-0 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-6 before:bg-linear-to-t before:to-transparent has-[[data-slot=page-footer]:empty]:hidden">
        {/* The same reserved gutter as the scroller above, so the panel stands in the column's line. */}
        <div className="overflow-hidden [scrollbar-gutter:stable]">
          <div
            ref={setFooterSlot}
            data-slot="page-footer"
            className={pageColumn(variant)}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * The bottom panel of the enclosing `PageContainer` (a form's save row). It is drawn into the container's slot,
 * which stays inside the container's DOM, so a submit button there still belongs to a form around the container.
 */
export function PageFooter({ children }: { children: ReactNode }) {
  const slot = useContext(FooterSlotContext);
  if (slot === null) return null;
  return createPortal(children, slot);
}
