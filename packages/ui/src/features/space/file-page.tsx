'use client';

import { useEffect } from 'react';
import { useFormatter, useTranslations } from 'use-intl';
import type { FileItem } from '@overture-os/contracts';
import { useResource } from '../../use-resource';
import { useSpaceFilter } from '../../lib/shell/use-space-filter';
import { ItemHeaderActions, OwnerHeaderActions } from './item-header';
import { ItemPageLoading } from './item-page-loading';
import { spaceApi, spacePath } from '@overture-os/client';
import { useAppPlatform } from '../../app-platform';
import { useReadErrors } from '../../read-errors';
import { formatFileSize } from '../../formats';
import { Button } from '../../button';
import { PageContainer } from '../../page-container';
import { isNotFound } from '../../admin-errors';
import { focusShellTarget } from '../../focus';
import { useFileDownload, useOpenPdf } from '../chat/open-file';
import { useFollowUp } from '../../lib/shell/use-follow-up';
import { useReloadOnReconnect } from '../../lib/shell/use-reload-on-reconnect';
import { useShellServices } from '../../lib/shell/shell-services';
import { FileView } from '../chat/file-view';
import { PageHeader } from '../../page-header';
import { ThreadNotice } from '../../thread-notice';

/** The page of a file or a picture: what the conversation's tab shows of it, under a header of its own. */
export function FilePage({ fileId }: { fileId: string }) {
  const t = useTranslations('space');
  const filter = useSpaceFilter();
  const { logger } = useAppPlatform();
  const { apiClient } = useShellServices();
  const file = useResource(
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
    useReadErrors(),
  );
  const { data, status, error, reload } = file;
  useReloadOnReconnect(file);
  const loaded = data !== undefined;
  useEffect(() => {
    if (loaded) focusShellTarget('page-title', logger);
  }, [loaded, logger]);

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
  const { navigate } = useAppPlatform();
  const followUp = useFollowUp();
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
        onDeleted={() =>
          followUp(() => navigate(spacePath(), { replace: true }))
        }
      />
    </div>
  ) : (
    <ItemHeaderActions title={file.name} onDownload={save} />
  );
}

/** The contents of a text and a picture; a PDF opens in a browser tab or a window of its own, and any other file is only downloaded. */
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
