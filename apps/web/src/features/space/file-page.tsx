'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import type { FileItem } from '@overture-os/contracts';
import { PageContainer } from '@/components/page-container';
import { PageHeader } from '@/components/page-header';
import { ThreadNotice } from '@/components/thread-notice';
import { Button } from '@/components/ui/button';
import { FileView } from '@/features/chat/file-view';
import { useFileDownload, useOpenPdf } from '@/features/chat/open-file';
import { useResource } from '@/hooks/use-resource';
import { useSpaceFilter } from '@/hooks/use-space-filter';
import { formatFileSize } from '@/i18n/formats';
import { isNotFound } from '@/lib/admin-errors';
import { focusShellTarget } from '@/lib/focus';
import { spacePath } from '@/lib/shell-route';
import { useShellServices } from '@/lib/shell/shell-services';
import { ItemHeaderActions, OwnerHeaderActions } from './item-header';
import { ItemPageLoading } from './item-page-loading';
import { spaceApi } from './space-api';

/** The page of a file or a picture: what the conversation's tab shows of it, under a header of its own. */
export function FilePage({ fileId }: { fileId: string }) {
  const t = useTranslations('space');
  const filter = useSpaceFilter();
  const { apiClient } = useShellServices();
  const { data, status, error, reload } = useResource(
    async () => {
      const file = await spaceApi.file(fileId);
      return {
        file,
        text:
          file.kind === 'text' ? await apiClient.readFileText(fileId) : null,
      };
    },
    fileId,
    'space',
  );
  const loaded = data !== undefined;
  useEffect(() => {
    if (loaded) focusShellTarget('page-title');
  }, [loaded]);

  if (isNotFound(error)) return <ThreadNotice variant="item-not-found" />;
  if (data === undefined)
    return status === 'error' ? (
      <ThreadNotice variant="item-load-error" onRetry={reload} />
    ) : (
      <ItemPageLoading />
    );
  return (
    <PageContainer variant="wide">
      <PageHeader
        title={data.file.name}
        parents={[{ title: t('title'), href: spacePath(filter) }]}
        oneLine
      >
        <Actions file={data.file} />
      </PageHeader>
      <Content {...data} />
    </PageContainer>
  );
}

function Actions({ file }: { file: FileItem }) {
  const router = useRouter();
  const download = useFileDownload();
  const save = (): void => download(file);
  return file.access === 'owner' ? (
    <div className="flex items-center gap-2">
      <OwnerHeaderActions
        item={{
          kind: 'file',
          id: file.id,
          title: file.name,
          noun: file.kind === 'image' ? 'image' : 'file',
        }}
        threadId={file.threadId}
        onDownload={save}
        onDeleted={() => router.push(spacePath())}
      />
    </div>
  ) : (
    <ItemHeaderActions title={file.name} onDownload={save} />
  );
}

/** The contents of a text and a picture; a PDF opens in a tab of the browser, and any other file is only downloaded. */
function Content({ file, text }: { file: FileItem; text: string | null }) {
  const t = useTranslations('space.page');
  const tMenu = useTranslations('space.menu');
  const tFiles = useTranslations('chat.files');
  const tFormats = useTranslations('formats');
  const format = useFormatter();
  const openPdf = useOpenPdf();
  const line = (size: { width: number; height: number } | null): string =>
    [
      ...(file.access === 'owner' ? [] : [file.owner.name]),
      formatFileSize(tFormats, file.size),
      ...(size === null ? [] : [t('dimensions', size)]),
      format.dateTime(new Date(file.createdAt), 'dayTime'),
    ].join(' · ');
  if (file.kind === 'image' || file.kind === 'text')
    return (
      <FileView
        shown={{ file, text }}
        line={line}
        failure={
          <p className="py-10 text-center text-ui">{tFiles('openFailed')}</p>
        }
      />
    );
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-muted-foreground text-caption">{line(null)}</p>
      {file.kind === 'pdf' && (
        <Button variant="outline" size="sm" onClick={() => openPdf(file)}>
          {tMenu('open')}
        </Button>
      )}
    </div>
  );
}
