'use client';

import { useTranslations } from 'next-intl';
import { PageContainer } from '@/components/page-container';
import { PageHeader } from '@/components/page-header';
import { TabLoading } from '@/components/tab-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useSpaceFilter } from '@/hooks/use-space-filter';
import { spacePath } from '@/lib/shell-route';

/** A document's or a file's page while it is read. */
export function ItemPageLoading() {
  const t = useTranslations('space');
  return (
    <PageContainer variant="wide">
      <PageHeader
        title={t('title')}
        parents={[{ title: t('title'), href: spacePath(useSpaceFilter()) }]}
        titleField={<Skeleton className="h-4 w-40" />}
      />
      <TabLoading label={t('loading')} />
    </PageContainer>
  );
}
