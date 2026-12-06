'use client';

import { useEffect, useEffectEvent, useRef } from 'react';
import { Button } from '@/components/ui/button';

/** The next page starts this far before the button scrolls into view, as the conversation list does (SB-10). */
const AUTO_LOAD_ROOT_MARGIN = '0px 0px 200px 0px';

/** "Show more" of a page's list: a click, or the button nearing the page's visible edge, reads the next page. */
export function ShowMoreButton({
  label,
  onLoadMore,
}: {
  label: string;
  onLoadMore: () => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const loadOnView = useEffectEvent(onLoadMore);

  useEffect(() => {
    const button = buttonRef.current;
    if (button === null) return;
    const observer = new IntersectionObserver(
      (records) => {
        if (records.some((record) => record.isIntersecting)) loadOnView();
      },
      {
        root: button.closest('[data-slot="page-scroller"]'),
        rootMargin: AUTO_LOAD_ROOT_MARGIN,
      },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, []);

  return (
    <Button
      ref={buttonRef}
      variant="ghost"
      size="sm"
      className="w-full"
      onClick={onLoadMore}
    >
      {label}
    </Button>
  );
}
