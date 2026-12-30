'use client';

import { LayoutGrid, PlusIcon, XIcon } from 'lucide-react';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useTranslations } from 'use-intl';

import {
  selectedTabOf,
  tabKey,
  type PanelStore,
  type PanelTab,
} from '@overture-os/client';

import { buttonVariants } from './button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './dropdown-menu';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip';
import { TooltipIconButton } from './tooltip-icon-button';
import { cn } from './utils';
import { selectedPillElement, toggleElement } from './workspace-panel';

type TabPresentation = { label: ReactNode; hint?: ReactNode; icon: ReactNode };
const pillSelector = (key: string): string =>
  `[data-panel-pill="${CSS.escape(key)}"]`;

/** The pinned Overview's value in the row: no tab key is a bare `overview`, and the store holds it as null. */
const OVERVIEW = 'overview';

/**
 * The panel's content: the row of pills — the pinned Overview first, then the tabs — with «+» and «×» in the chrome
 * row, and the selected tab's body, Overview's while no tab is selected.
 */
export function WorkspaceTabs({
  panel,
  views,
  presentation,
  onHide,
  close,
  keyboardInset = 0,
  focusBeside,
  children,
}: {
  panel: PanelStore;
  views: readonly PanelTab[];
  presentation: (tab: PanelTab) => TabPresentation;
  onHide: () => void;
  close: (key: string) => void;
  keyboardInset?: number;
  focusBeside?: () => void;
  children: (selected: PanelTab | null, onClose: () => void) => ReactNode;
}) {
  const t = useTranslations('shell.panel');
  const state = useSyncExternalStore(
    panel.subscribe,
    panel.getState,
    panel.getInitialState,
  );
  const { tabs, focusPending } = state;
  const selected = selectedTabOf(state);
  const hintId = useId();

  // An open from the feed or the menu puts focus on the selected pill (UXRD KD-7); "Ask aside" in the beside
  // conversation's field, which appears with its tab's body (design-beside.md, KD-4).
  useEffect(() => {
    if (focusPending === null) return;
    panel.setState({ focusPending: null });
    if (focusPending === 'beside-composer') focusBeside?.();
    else selectedPillElement()?.focus();
  }, [focusPending, panel, selected, focusBeside]);

  // Esc on the row goes back to the button that opened the selected tab, else to the panel button (Accessibility).
  const backFromRow = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape') return;
    const key = panel.getState().selected;
    const target =
      (key === null ? null : panel.openerOf(key)) ?? toggleElement();
    target?.focus();
  };

  const closeByKey = (event: KeyboardEvent<HTMLElement>, key: string): void => {
    if (event.key !== 'Delete') return;
    event.preventDefault();
    close(key);
  };

  const selectedKey = selected === null ? null : tabKey(selected);
  const { listRef, fade } = useSelectedInView(selectedKey, tabs);
  return (
    <Tabs
      value={selectedKey ?? OVERVIEW}
      onValueChange={(value: string) =>
        panel.select(value === OVERVIEW ? null : value)
      }
      className="min-h-0 flex-1 gap-0"
      // The bottom of a tab stands above the on-screen keyboard and the device's home indicator.
      style={{
        paddingBottom: `max(${keyboardInset}px, env(safe-area-inset-bottom))`,
      }}
    >
      <div className="flex h-(--chrome-height) shrink-0 items-center gap-1 px-3">
        <span id={hintId} hidden>
          {t('tabHint')}
        </span>
        <TabsList
          variant="pill"
          aria-label={t('tabList')}
          onKeyDown={backFromRow}
          className="min-w-0 flex-1"
        >
          <OverviewPill />
          {/* Only the tabs scroll and fade; Overview and its line stay at the left edge, in the same tab list. */}
          <div
            ref={listRef}
            className="no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto"
            style={fadeStyle(fade)}
          >
            {tabs.map((tab) => {
              const key = tabKey(tab);
              return (
                <Pill
                  key={key}
                  {...presentation(tab)}
                  tabKeyValue={key}
                  hintId={hintId}
                  onKeyDown={(event) => closeByKey(event, key)}
                  onClose={() => close(key)}
                />
              );
            })}
          </div>
        </TabsList>
        <ViewMenu panel={panel} views={views} presentation={presentation} />
        <TooltipIconButton
          tooltip={t('hide')}
          size="icon-sm"
          className="text-subtle-foreground hover:text-muted-foreground size-7 p-0 touch:size-7"
          onClick={onHide}
        >
          <XIcon aria-hidden />
        </TooltipIconButton>
      </div>
      <TabsContent
        value={selectedKey ?? OVERVIEW}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4"
      >
        {children(selected, () => {
          if (selectedKey !== null) close(selectedKey);
        })}
      </TabsContent>
    </Tabs>
  );
}

/** A pill's wrapper around its tab: hover and the selected fill cover the tab and anything beside it. */
const PILL_WRAPPER =
  'text-muted-foreground hover:bg-state-hover has-data-active:bg-state-active has-data-active:text-foreground flex h-7 shrink-0 items-center rounded-md';

/**
 * The pinned Overview pill (tab-pill, «Закреплённая таблетка»): first, without «×» or the Delete description, and a
 * hairline after it before the scrolling tabs.
 */
function OverviewPill() {
  const t = useTranslations('shell.panel.views');
  return (
    <div className="flex shrink-0 items-center gap-1">
      <div className={PILL_WRAPPER}>
        <TabsTrigger
          value={OVERVIEW}
          data-panel-pill={OVERVIEW}
          className="group-data-[variant=pill]/tabs-list:pr-1.5"
        >
          <LayoutGrid aria-hidden />
          <span>{t('overview')}</span>
        </TabsTrigger>
      </div>
      <span aria-hidden className="bg-border-hairline h-4 w-px" />
    </div>
  );
}

/** The width of the fade at a clipped edge of the row (tab-pill, «Ряд»). */
const FADE_PX = 24;

type Fade = { start: boolean; end: boolean };

/** Fades the clipped edges only: a row that fits, or its scrolled-to end, stays sharp. */
function fadeStyle({ start, end }: Fade): CSSProperties | undefined {
  if (!start && !end) return undefined;
  const from = start ? 'transparent' : 'black';
  const to = end ? 'transparent' : 'black';
  const mask = `linear-gradient(to right, ${from} 0, black ${start ? FADE_PX : 0}px, black calc(100% - ${end ? FADE_PX : 0}px), ${to} 100%)`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

/**
 * Keeps the selected pill whole in view of the row (tab-pill: the selected pill is always scrolled fully into view)
 * whenever the selection or a width changes — a pill's name arriving after a reload widens it — and says which
 * edges are clipped.
 */
function useSelectedInView(
  selectedKey: string | null,
  tabs: readonly PanelTab[],
): { listRef: RefObject<HTMLDivElement | null>; fade: Fade } {
  const listRef = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState<Fade>({ start: false, end: false });

  useEffect(() => {
    const list = listRef.current;
    if (list === null) return;
    const measureFade = (): void => {
      const start = list.scrollLeft > 0;
      const end = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
      setFade((current) =>
        current.start === start && current.end === end
          ? current
          : { start, end },
      );
    };
    const reveal = (): void => {
      const pill =
        selectedKey === null
          ? null
          : list
              .querySelector<HTMLElement>(pillSelector(selectedKey))
              ?.closest<HTMLElement>('[data-pill-wrapper]');
      if (pill != null) {
        const row = list.getBoundingClientRect();
        const box = pill.getBoundingClientRect();
        // Clear of the fade; at the row's own ends the scroll stops by itself.
        const left = row.left + FADE_PX;
        const right = row.right - FADE_PX;
        if (box.left < left) list.scrollLeft -= left - box.left;
        else if (box.right > right) list.scrollLeft += box.right - right;
      }
      measureFade();
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    for (const child of Array.from(list.children)) observer.observe(child);
    list.addEventListener('scroll', measureFade, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener('scroll', measureFade);
    };
  }, [selectedKey, tabs]);

  return { listRef, fade };
}

/**
 * One pill (tab-pill, Anatomy): the tab with the view's icon and name, and the pointer-only «×» beside it in a shared
 * wrapper, since a button cannot hold a button. A cut name shows whole in a tooltip below.
 */
function Pill({
  icon,
  label,
  hint,
  tabKeyValue,
  hintId,
  onKeyDown,
  onClose,
}: {
  tabKeyValue: string;
  hintId: string;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  onClose: () => void;
} & TabPresentation) {
  const nameRef = useRef<HTMLSpanElement>(null);
  const [truncated, setTruncated] = useState(false);
  // The name arrives after its first read and may cross the 160 px limit: measured on every change of its text or size.
  useLayoutEffect(() => {
    const name = nameRef.current;
    if (name === null) return;
    const measure = (): void =>
      setTruncated(name.scrollWidth > name.clientWidth);
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(name);
    const rewritten = new MutationObserver(measure);
    rewritten.observe(name, {
      characterData: true,
      childList: true,
      subtree: true,
    });
    return () => {
      resized.disconnect();
      rewritten.disconnect();
    };
  }, []);
  return (
    <div data-pill-wrapper="" className={cn(PILL_WRAPPER, 'group/pill pr-1')}>
      <Tooltip disabled={!truncated && hint === undefined}>
        <TooltipTrigger
          render={
            <TabsTrigger
              value={tabKeyValue}
              data-panel-pill={tabKeyValue}
              aria-describedby={hintId}
              onKeyDown={onKeyDown}
            />
          }
        >
          {icon}
          <span ref={nameRef}>{label}</span>
        </TooltipTrigger>
        <TooltipContent side="bottom">{hint ?? label}</TooltipContent>
      </Tooltip>
      {/* Pointer only: the keyboard closes a tab with Delete (tab-pill, Accessibility). */}
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        onClick={onClose}
        className="text-subtle-foreground hover:bg-state-hover hover:text-foreground flex size-4 shrink-0 items-center justify-center rounded-sm"
      >
        <XIcon className="size-3" />
      </button>
    </div>
  );
}

/** «+» (MC-3): the conversation's views; an open view is selected, another opens at the end of the row. */
function ViewMenu({
  panel,
  views,
  presentation,
}: {
  panel: PanelStore;
  views: readonly PanelTab[];
  presentation: (tab: PanelTab) => TabPresentation;
}) {
  const t = useTranslations('shell.panel');
  const commands = useTranslations('shell.palette.commands');
  const chosen = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu onOpenChange={(open) => open && (chosen.current = false)}>
      <DropdownMenuTrigger
        ref={trigger}
        aria-label={t('addView')}
        className={cn(
          buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
          // One size on any pointer (tab-pill, Variants & Sizes): over the button's own touch size.
          'text-subtle-foreground hover:text-muted-foreground data-popup-open:bg-state-active size-7 shrink-0 p-0 touch:size-7',
        )}
      >
        <PlusIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        aria-label={t('addView')}
        // After a choice focus goes to the selected pill; Esc returns it to «+».
        finalFocus={() =>
          chosen.current ? (selectedPillElement() ?? true) : true
        }
      >
        {views.map((view) => {
          const { label, icon } = presentation(view);
          return (
            <DropdownMenuItem
              key={tabKey(view)}
              onClick={() => {
                chosen.current = true;
                // «+» is the opener Esc on the row goes back to: the item leaves with the menu.
                panel.open(panel.getState().threadId, view, trigger.current);
              }}
            >
              {icon}
              {label}
            </DropdownMenuItem>
          );
        })}
        {panel.hasClosedTab() && (
          <DropdownMenuItem
            onClick={() => {
              chosen.current = true;
              panel.reopenClosed();
            }}
          >
            {commands('reopen-tab')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
