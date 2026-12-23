'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { SKELETON_DELAY_MS } from '@/components/tab-state';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { Resource } from '@/hooks/use-resource';
import { usePanelControls } from '@/features/chat/cards/compact-card';
import { cn } from '@/lib/utils';

/** How many items a widget's preview shows before «and N more». */
export const PREVIEW_ITEMS = 3;

/** A widget's data: still read, not read, or its items — none means no widget. */
export type WidgetItems<T> =
  | { status: 'loading' }
  | { status: 'error'; retry: () => void }
  | { status: 'ready'; items: readonly T[] };

/** The items of a read the panel holds: loading until its first answer, an error with its retry, then the items. */
export function itemsOfResource<D, T>(
  resource: Resource<D>,
  itemsOf: (data: D) => readonly T[],
): WidgetItems<T> {
  if (resource.data !== undefined)
    return { status: 'ready', items: itemsOf(resource.data) };
  return resource.status === 'error'
    ? { status: 'error', retry: resource.reload }
    : { status: 'loading' };
}

/** The conversation's view as its widgets read it: null until a read succeeds; `failed` — the last read did not. */
export type ViewRead<V> = {
  view: V | null;
  failed: boolean;
  retrying: boolean;
  retry: () => void;
};

/** What stands in place of items the view cannot give: the error with its retry, a skeleton while a read runs. */
const withoutItems = ({
  failed,
  retrying,
  retry,
}: ViewRead<unknown>): WidgetItems<never> =>
  failed && !retrying ? { status: 'error', retry } : { status: 'loading' };

/** The items of the conversation's view; once it was read, a failed re-read keeps its last items. */
export function itemsOfView<V, T>(
  read: ViewRead<V>,
  itemsOf: (view: V) => readonly T[],
): WidgetItems<T> {
  return read.view === null
    ? withoutItems(read)
    : { status: 'ready', items: itemsOf(read.view) };
}

/** The tools allowed to the conversation: after a failed read an empty list may be stale, so it is not «none». */
export function grantedToolItems<T>(
  read: ViewRead<{ grantedTools: readonly T[] }>,
): WidgetItems<T> {
  const widget = itemsOfView(read, (view) => view.grantedTools);
  return read.failed && widgetHidden(widget) ? withoutItems(read) : widget;
}

/** A widget that shows nothing: read, and without items. */
export const widgetHidden = (widget: WidgetItems<unknown>): boolean =>
  widget.status === 'ready' && widget.items.length === 0;

type Heading = {
  Icon: LucideIcon;
  /** The icon's colour role where it is not muted: «Waiting for you» is drawn in the approval role. */
  tone?: string;
  heading: string;
};

/**
 * The Overview's widget frame: the kind's icon, heading, count and heading end over its body; the
 * skeleton after 150 ms while its data is read, the error with «Try again», nothing without items. The heading is a
 * button only with `onOpen` — its view is in the menu «+» — and then ends with «All ›». Our own: neither Elements nor
 * Tool UI has a heading with a count over a preview of several items.
 */
export function OverviewWidget<T>({
  Icon,
  tone,
  heading,
  widget,
  count,
  end,
  onOpen,
  children,
}: Heading & {
  widget: WidgetItems<T>;
  count?: (items: readonly T[]) => string;
  /** The heading's end where no full view opens: the agents' summary. */
  end?: (items: readonly T[]) => ReactNode;
  onOpen?: ((button: HTMLElement) => void) | null;
  children: (items: readonly T[]) => ReactNode;
}) {
  const t = useTranslations('shell.panel');
  if (widget.status === 'loading')
    return <WidgetLoading Icon={Icon} tone={tone} heading={heading} />;
  if (widget.status === 'error')
    return (
      <WidgetFrame>
        <HeadingLine Icon={Icon} tone={tone} heading={heading} />
        <div className="flex min-h-7 items-center justify-between gap-2">
          <p className="text-destructive text-caption">{t('loadError')}</p>
          <Button variant="outline" size="sm" onClick={widget.retry}>
            {t('retry')}
          </Button>
        </div>
      </WidgetFrame>
    );
  const { items } = widget;
  if (items.length === 0) return null;
  const countText = count?.(items);
  return (
    <WidgetFrame>
      {onOpen == null ? (
        <HeadingLine
          Icon={Icon}
          tone={tone}
          heading={heading}
          count={countText}
          end={end?.(items)}
        />
      ) : (
        <HeadingButton
          Icon={Icon}
          tone={tone}
          heading={heading}
          count={countText}
          onOpen={onOpen}
        />
      )}
      {children(items)}
    </WidgetFrame>
  );
}

/** The frame: 1 px border, the card surface, radius lg, 8 px above and below and 12 px at the sides. */
function WidgetFrame({ children }: { children: ReactNode }) {
  return (
    <section className="bg-card flex w-full min-w-0 flex-col rounded-lg border px-3 py-2">
      {children}
    </section>
  );
}

/** Icon in its 20 px slot, the heading and its count after « · ». */
function HeadingText({
  Icon,
  tone = 'text-muted-foreground',
  heading,
  count,
}: Heading & { count?: string }) {
  return (
    <>
      <span className="flex size-5 shrink-0 items-center justify-center">
        <Icon aria-hidden className={cn(tone, 'size-3.5')} />
      </span>
      <h2 className="text-foreground min-w-0 truncate text-ui font-medium">
        {heading}
        {count !== undefined && (
          <span className="text-muted-foreground font-normal tabular-nums">
            {` · ${count}`}
          </span>
        )}
      </h2>
    </>
  );
}

function HeadingLine({
  Icon,
  tone,
  heading,
  count,
  end,
}: Heading & { count?: string; end?: ReactNode }) {
  return (
    <div className="flex h-7 min-w-0 items-center gap-2">
      <HeadingText Icon={Icon} tone={tone} heading={heading} count={count} />
      {end != null && (
        <span className="text-muted-foreground ms-auto shrink-0 text-caption tabular-nums">
          {end}
        </span>
      )}
    </div>
  );
}

/** A heading that opens its view: named «{heading}, {count}», described «Open the “{heading}” tab». */
function HeadingButton({
  Icon,
  tone,
  heading,
  count,
  onOpen,
}: Heading & { count?: string; onOpen: (button: HTMLElement) => void }) {
  const t = useTranslations('shell.panel.overview');
  const controls = usePanelControls();
  const descriptionId = useId();
  return (
    <>
      <span id={descriptionId} hidden>
        {t('headerDescription', { heading })}
      </span>
      <button
        type="button"
        aria-label={
          count === undefined ? heading : t('headerName', { heading, count })
        }
        aria-describedby={descriptionId}
        aria-controls={controls}
        onClick={(event) => onOpen(event.currentTarget)}
        className="hover:bg-state-hover focus-inset -mx-1 flex h-7 min-w-0 items-center gap-2 rounded-md px-1 text-left touch:min-h-10"
      >
        <HeadingText Icon={Icon} tone={tone} heading={heading} count={count} />
        <span className="ms-auto flex shrink-0 items-center gap-0.5">
          <span className="text-muted-foreground text-caption">{t('all')}</span>
          <ChevronRight
            aria-hidden
            className="text-subtle-foreground size-3.5"
          />
        </span>
      </button>
    </>
  );
}

/** The heading without a count and two skeleton rows, 150 ms after the tab is chosen. */
function WidgetLoading(heading: Heading) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), SKELETON_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!late) return null;
  return (
    <WidgetFrame>
      <HeadingLine {...heading} />
      <div aria-hidden className="flex flex-col">
        <Skeleton className="my-1.5 h-4 w-4/5" />
        <Skeleton className="my-1.5 h-4 w-3/5" />
      </div>
    </WidgetFrame>
  );
}

/**
 * The frame's list: the first three items and, under them, «and N more» in the text
 * column, which does not press.
 */
export function OverviewList<T>({
  items,
  keyOf,
  children,
}: {
  items: readonly T[];
  keyOf: (item: T) => string;
  children: (item: T) => ReactNode;
}) {
  const t = useTranslations('shell.panel.overview');
  const rest = items.length - PREVIEW_ITEMS;
  return (
    <>
      <ul className="flex min-w-0 flex-col">
        {items.slice(0, PREVIEW_ITEMS).map((item) => (
          <li key={keyOf(item)} className="min-w-0">
            {children(item)}
          </li>
        ))}
      </ul>
      {rest > 0 && (
        <p className="text-muted-foreground ps-7 text-caption leading-7">
          {t('more', { count: rest })}
        </p>
      )}
    </>
  );
}

/**
 * A row's one line: an icon in the 20 px slot, the text cut at its end, the Caption on the right. A plain
 * text is its own hint; a marked-up one (a file's name) brings its own.
 */
export function RowLine({
  icon,
  text,
  aside,
}: {
  icon?: ReactNode;
  text: ReactNode;
  aside: string;
}) {
  return (
    <span className="flex h-7 w-full min-w-0 items-center gap-2">
      <span className="flex size-5 shrink-0 items-center justify-center">
        {icon}
      </span>
      <span
        title={typeof text === 'string' ? text : undefined}
        className="text-foreground min-w-0 flex-1 truncate text-ui"
      >
        {text}
      </span>
      <span className="text-muted-foreground shrink-0 text-caption tabular-nums">
        {aside}
      </span>
    </span>
  );
}

/** A row that opens its item: the whole row is the button, hover fills it. */
export const ROW_BUTTON =
  'hover:bg-state-hover focus-inset -mx-1 flex w-[calc(100%+0.5rem)] min-w-0 rounded-md px-1 text-left touch:min-h-10';

/** Joins a row's parts into its accessible name: «{text}, {second line}, {right}». */
export const rowName = (...parts: readonly string[]): string =>
  parts.filter((part) => part !== '').join(', ');
