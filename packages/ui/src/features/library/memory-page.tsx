'use client';

import { buttonVariants } from '../../button';
import { builtinName } from '../../builtin-name';
import { focusShellTarget } from '../../focus';
import { MemoryTable } from '../../memory-table';
import { PageContainer } from '../../page-container';
import { ShellLink } from '../../shell-link';
import { isHiddenFromViewer } from './library-errors';
import { useAdminTitles } from '../../lib/shell/use-admin-titles';
import { PageHeader } from '../../page-header';
import { ThreadNotice } from '../../thread-notice';
import { RecordSkeleton } from './record-skeleton';
import { useEffect, useState } from 'react';
import { Info } from 'lucide-react';
import { useLocale, useTranslations } from 'use-intl';
import { LanguageSchema, type RecordDetail } from '@overture-os/contracts';
import { RecordPlaceholder } from '../../record-placeholder';
import { useLogger } from '../../app-platform';
import { useReadErrors } from '../../read-errors';
import { useReloadOnReconnect } from '../../lib/shell/use-reload-on-reconnect';
import { useResource } from '../../use-resource';
import {
  adminRecordPath,
  libraryPath,
  recordPath,
  libraryApi,
  systemLibraryApi,
} from '@overture-os/client';

export type MemoryPageProps = { id: string; variant: 'library' | 'panel' };

/**
 * UXRD ME-01: a deep agent's memory in the library and in the panel. The record and the memory are read in
 * parallel on open (read-on-open). A 404 of either read, the memory's 403 `MEMORY_FORBIDDEN` or an agent at this
 * address is the place's "Not found" (ME-04), which names nothing; until the memory has answered nothing of the
 * record is drawn, so a closed memory never shows its deep agent's name first.
 */
export function MemoryPage({ id, variant }: MemoryPageProps) {
  const t = useTranslations('library');
  const locale = LanguageSchema.parse(useLocale());
  const readErrors = useReadErrors();
  const record = useResource(
    () =>
      variant === 'library' ? libraryApi.get(id) : systemLibraryApi.get(id),
    `${variant}:record:${id}`,
    'library',
    readErrors,
  );
  const memory = useResource(
    () => libraryApi.memory(id),
    `memory:${id}`,
    'library',
    readErrors,
  );
  useReloadOnReconnect(record);
  useReloadOnReconnect(memory);
  // The memory's first answer, kept so that a retry of a failed read keeps the header on screen.
  const [answered, setAnswered] = useState(false);
  if (!answered && memory.status !== 'loading') setAnswered(true);

  if (
    isHiddenFromViewer(record.error) ||
    isHiddenFromViewer(memory.error) ||
    record.data?.kind === 'agent'
  ) {
    return variant === 'library' ? (
      <ThreadNotice variant="library-not-found" />
    ) : (
      <ThreadNotice variant="record-not-found" section="library" />
    );
  }
  if (record.status === 'error') {
    return variant === 'library' ? (
      <ThreadNotice variant="library-load-error" onRetry={record.reload} />
    ) : (
      <RecordPlaceholder
        section="library"
        resource={record}
        loadFailed={t('memory.loadFailed')}
      />
    );
  }
  if (record.data === undefined || !answered) {
    return variant === 'library' ? (
      <PageContainer variant="narrow">
        <RecordSkeleton />
      </PageContainer>
    ) : (
      <RecordPlaceholder
        section="library"
        resource={{ status: 'loading', reload: record.reload }}
        loadFailed={t('memory.loadFailed')}
      />
    );
  }

  const title = t('memory.title', { name: builtinName(record.data, locale) });
  const content = (
    <>
      {memory.data?.selfLearning === false && (
        <p className="flex items-start gap-1.5 text-ui text-foreground">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0 text-info" />
          {t('memory.selfLearningOff')}
        </p>
      )}
      <MemoryTable
        caption={title}
        memory={memory}
        empty={{
          title: t('memory.empty.title'),
          description: t('memory.empty.text'),
        }}
        remove={(memoryId) => libraryApi.deleteMemory(id, memoryId)}
        history={(memoryId) => libraryApi.memoryHistory(id, memoryId)}
        revert={(memoryId, body) => libraryApi.revertMemory(id, memoryId, body)}
        author="name"
      />
    </>
  );
  const page = (
    <>
      <MemoryHeader record={record.data} title={title} variant={variant} />
      <div className="flex min-w-0 flex-col gap-4">{content}</div>
    </>
  );
  // The panel's container holds its screens; the library page has its own narrow one.
  if (variant === 'panel') return page;
  return <PageContainer variant="narrow">{page}</PageContainer>;
}

/** MC-2: the `h1`, the parent of the place and "Open deep agent"; focus lands on the `h1` once it is drawn. */
function MemoryHeader({
  record,
  title,
  variant,
}: {
  record: RecordDetail;
  title: string;
  variant: MemoryPageProps['variant'];
}) {
  const titles = useAdminTitles();
  const logger = useLogger();
  const t = useTranslations('library');
  useEffect(() => {
    focusShellTarget('page-title', logger);
  }, [record.id, logger]);

  const library = variant === 'library';
  return (
    <PageHeader
      title={title}
      parents={[
        library
          ? { title: t('screen.title'), href: libraryPath() }
          : titles.parent('library'),
      ]}
      area={library ? undefined : titles.panel}
    >
      <ShellLink
        href={
          library
            ? recordPath(record.id)
            : adminRecordPath('library', record.id)
        }
        className={buttonVariants({
          variant: 'outline',
          size: 'sm',
        })}
      >
        {t('memory.openDeepAgent')}
      </ShellLink>
    </PageHeader>
  );
}
