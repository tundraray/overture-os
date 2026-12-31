import {
  ArchiveIcon,
  BellIcon,
  MessageSquareIcon,
  XIcon,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  ARCHIVE_PATH,
  isConversationShown,
  isProjectShown,
  NOTIFICATIONS_PATH,
  parseShellRoute,
  pathOf,
  threadIdOf,
} from '@overture-os/client';
import {
  cn,
  leaveThenGo,
  sectionOf,
  Tabs,
  TabsList,
  TabsTrigger,
  TooltipIconButton,
  useConversationName,
  useShellServices,
  useThreadTitles,
} from '@overture-os/ui';

import { NEW_CHAT_PATH, type WindowTab, type WindowTabs } from './window-tabs';

const PAGE_ICONS: Partial<Record<string, LucideIcon>> = {
  [ARCHIVE_PATH]: ArchiveIcon,
  [NOTIFICATIONS_PATH]: BellIcon,
};

/**
 * The name of a tab: a section's screen tells its own, and the section's name stands there until then; a conversation
 * keeps its last known title when it leaves the history. A closed project or conversation has the title of its notice.
 */
function useTabNames(): (tab: WindowTab) => string {
  const t = useTranslations('shell');
  const tCentre = useTranslations('notificationCentre');
  const titles = useThreadTitles();
  const conversationName = useConversationName();
  const { status } = useShellServices();
  const shown = useStore(status);
  const [known, setKnown] = useState(titles);
  if ([...titles].some(([id, title]) => known.get(id) !== title)) {
    setKnown(new Map([...known, ...titles]));
  }

  return ({ address, name }) => {
    const path = pathOf(address);
    const route = parseShellRoute(path);
    const section = sectionOf(route);
    if (section !== undefined) {
      return route.kind === 'project' && !isProjectShown(shown, route.projectId)
        ? t('notice.projectNotFound.title')
        : (name ?? t(section.label));
    }
    if (path === NEW_CHAT_PATH) return t('sidebar.newChat');
    if (path === ARCHIVE_PATH) return t('page.archive');
    if (path === NOTIFICATIONS_PATH) return tCentre('title');

    const threadId = threadIdOf(path) ?? '';
    return isConversationShown(shown, threadId)
      ? conversationName({ id: threadId, title: known.get(threadId) })
      : t('notice.notFound.title');
  };
}

/** The screens open in the window; choosing another one and closing the one on view ask about unsaved changes. */
export function TabRow({ tabs }: { tabs: WindowTabs }) {
  const t = useTranslations('shell.tabs');
  const { leaveGuard } = useShellServices();
  const { tabs: opened, active } = useStore(tabs);
  const nameOf = useTabNames();
  const listRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = listRef.current;
    const tab = selectedRef.current;
    if (list === null || tab === null) return;

    const observer = new ResizeObserver(() =>
      tab.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
    );

    observer.observe(list);
    observer.observe(tab);
    return () => observer.disconnect();
  }, [active]);

  const close = (key: string): void => {
    const go = (): void => {
      tabs.close(key);

      requestAnimationFrame(() =>
        selectedRef.current
          ?.querySelector<HTMLElement>('[role="tab"]')
          ?.focus(),
      );
    };

    if (key === active) leaveThenGo(leaveGuard, go);
    else go();
  };

  return (
    <Tabs
      value={active}
      onValueChange={(key) =>
        leaveThenGo(leaveGuard, () => tabs.select(String(key)))
      }
      className="min-w-0 flex-1"
    >
      <TabsList
        ref={listRef}
        aria-label={t('label')}
        variant="pill"
        className="relative min-w-0 overflow-x-auto [scrollbar-width:none]"
      >
        {opened.map((tab) => {
          const { key } = tab;
          const path = pathOf(tab.address);
          const name = nameOf(tab);

          const Icon =
            sectionOf(parseShellRoute(path))?.Icon ??
            PAGE_ICONS[path] ??
            MessageSquareIcon;

          const closeLabel = t('close', { title: name });
          return (
            <div
              key={key}
              ref={key === active ? selectedRef : null}
              className={cn(
                'flex h-7 min-w-24 shrink-0 items-center rounded-md pr-0.5 hover:bg-state-hover touch:h-9',
                key === active && 'bg-state-active text-foreground',
              )}
            >
              <TabsTrigger
                value={key}
                title={name}
                className="min-w-0 flex-1 justify-start"
              >
                <Icon aria-hidden />
                <span>{name}</span>
              </TabsTrigger>
              <TooltipIconButton
                className="size-7 touch:size-9"
                tooltip={closeLabel}
                aria-label={closeLabel}
                onClick={() => close(key)}
              >
                <XIcon aria-hidden className="size-3.5" />
              </TooltipIconButton>
            </div>
          );
        })}
      </TabsList>
    </Tabs>
  );
}
