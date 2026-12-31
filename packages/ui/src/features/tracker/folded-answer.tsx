'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { Button } from '../../elements';
import { cn } from '../../lib';
import { DocumentMarkdown } from '../chat/content/document-markdown';

/** The height a folded answer keeps; the same as `max-h-80`. */
const FOLDED_HEIGHT = 320;

/**
 * The agent's answer as in the chat; one taller than 320 px fades out there until "Show more". The whole text is always
 * in the page, and a link below the edge opens the answer when it takes focus. `children` stand in the button's row.
 */
export function FoldedAnswer({
  text,
  children,
}: {
  text: string;
  children: ReactNode;
}) {
  const t = useTranslations('tracker.run');
  const contentRef = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const folded = tall && !expanded;

  // Charts are drawn later than the text, so the height is followed.
  useEffect(() => {
    const content = contentRef.current;
    if (content === null) return;

    const observer = new ResizeObserver(() =>
      setTall(content.offsetHeight > FOLDED_HEIGHT),
    );

    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="flex flex-col gap-2">
      <div
        className={cn(
          !expanded && 'max-h-80 overflow-hidden',
          folded &&
            '[mask-image:linear-gradient(to_bottom,black_calc(100%-4rem),transparent)]',
        )}
        onFocus={({ target }) => {
          const content = contentRef.current;
          if (!folded || content === null) return;

          const bottom =
            target.getBoundingClientRect().bottom -
            content.getBoundingClientRect().top;

          if (bottom > FOLDED_HEIGHT) setExpanded(true);
        }}
      >
        <div ref={contentRef} className="flow-root">
          <DocumentMarkdown text={text} />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {tall && (
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            className="-ms-3 aria-expanded:bg-transparent aria-expanded:hover:bg-state-hover"
            onClick={() => setExpanded(!expanded)}
          >
            {t(expanded ? 'showLess' : 'showMore')}
          </Button>
        )}
        {children}
      </div>
    </div>
  );
}
