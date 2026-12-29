'use client';

import { useTranslations } from 'use-intl';
import { useSpaceFilter } from '../../lib/shell/use-space-filter';
import { spacePath } from '@overture-os/client';
import { PageContainer } from '../../page-container';
import { TabLoading } from '../../tab-state';
import { PageHeader } from '../../page-header';

/** A document's or a file's page while it is read. */
export function ItemPageLoading() {
  const t = useTranslations('space');
  return (
    <PageContainer variant="wide">
      <PageHeader
        title={t('title')}
        parents={[{ title: t('title'), href: spacePath(useSpaceFilter()) }]}
        loading
      />
      <TabLoading label={t('loading')} />
    </PageContainer>
  );
}
