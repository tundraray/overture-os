'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { spacePath } from '@overture-os/client';

import { PageContainer, TabLoading } from '../../elements';
import { isNotFound, type Resource } from '../../lib';
import { useFocusPageTitle, useSpaceFilter } from '../../lib/shell';
import { PageHeader, ThreadNotice } from '../../shared';

/** The frame of a document's or a file's page: loading, not found, a failed read, and the item once it is read. */
export function ItemPage<T>({
  resource: { data, status, error, reload },
  children,
}: {
  resource: Resource<T>;
  children: (data: T) => ReactNode;
}) {
  if (isNotFound(error)) return <ThreadNotice variant="item-not-found" />;
  if (data === undefined) {
    return status === 'error' ? (
      <ThreadNotice variant="item-load-error" onRetry={reload} />
    ) : (
      <ItemPageLoading />
    );
  }

  return <LoadedItem>{children(data)}</LoadedItem>;
}

/** Mounts with the item read, so focus waits for its title. */
function LoadedItem({ children }: { children: ReactNode }) {
  useFocusPageTitle();
  return children;
}

function ItemPageLoading() {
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
