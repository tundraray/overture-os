'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';

import { TabsList, TabsTrigger } from '@overture-os/ui';

import { ChangedDot } from './levels/level-select';

type RecordTabListProps<Tab extends string> = {
  tabs: readonly Tab[];
  label: (tab: Tab) => string;
  href: (tab: Tab) => string;
  /** The tab whose draft has unsaved changes. */
  changedTab: Tab | null;
};

/**
 * The tab strip of a record page: each tab is a link to its own address. At a narrow width the list scrolls sideways
 * without a visible scrollbar, and never vertically — the active line sits inside the list's height, where the default
 * would put it a pixel below. The tabs start at the left: a centred list that overflows would cut its first tab beyond
 * the scroll's reach.
 */
export function RecordTabList<Tab extends string>({
  tabs,
  label,
  href,
  changedTab,
}: RecordTabListProps<Tab>) {
  const t = useTranslations('admin.levels');
  return (
    <TabsList
      variant="line"
      className="no-scrollbar max-w-full justify-start overflow-x-auto overflow-y-hidden"
    >
      {tabs.map((tab) => (
        <TabsTrigger
          key={tab}
          value={tab}
          nativeButton={false}
          className="flex-none after:-bottom-1!"
          // Same page: a plain link, so the leave guard does not ask.
          render={<Link href={href(tab)} />}
        >
          {label(tab)}
          {tab === changedTab && (
            <>
              <ChangedDot />
              <span className="sr-only"> {t('tabChanged')}</span>
            </>
          )}
        </TabsTrigger>
      ))}
    </TabsList>
  );
}
