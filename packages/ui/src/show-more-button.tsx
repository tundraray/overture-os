'use client';

import { Button } from './button';
import { useLoadOnView } from './use-load-on-view';

/** "Show more" of a page's list: a click, or the button nearing the page's visible edge, reads the next page. */
export function ShowMoreButton({
  label,
  onLoadMore,
}: {
  label: string;
  onLoadMore: () => void;
}) {
  const buttonRef = useLoadOnView<HTMLButtonElement>(
    onLoadMore,
    '[data-slot="page-scroller"]',
  );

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
