'use client';

import { useFormatter, useTranslations } from 'use-intl';

import { spaceApi, spacePath } from '@overture-os/client';
import type { FileItem } from '@overture-os/contracts';

import { Button, PageContainer } from '../../elements';
import { formatFileSize, useAppPlatform, useResource } from '../../lib';
import {
  useFollowUp,
  useReloadOnReconnect,
  useShellServices,
  useSpaceFilter,
} from '../../lib/shell';
import { PageHeader } from '../../shared';
import { FileView } from '../chat/file-view';
import { useFileDownload, useOpenPdf } from '../chat/open-file';

import { ItemHeaderActions, OwnerHeaderActions } from './item-header';
import { ItemPage } from './item-page';

/** The page of a file or a picture: what the conversation's tab shows of it, under a header of its own. */
export function FilePage({ fileId }: { fileId: string }) {
  const t = useTranslations('space');
  const filter = useSpaceFilter();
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
  );

  useReloadOnReconnect(file);
  return (
    <ItemPage resource={file}>
      {(data) => (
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
      )}
    </ItemPage>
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

  if (file.kind === 'image' || file.kind === 'text') {
    return (
      <FileView
        shown={{ file, text }}
        line={line}
        failure={
          <p className="py-10 text-center text-ui">{tFiles('openFailed')}</p>
        }
      />
    );
  }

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
