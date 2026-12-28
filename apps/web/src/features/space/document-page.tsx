'use client';

import { Button } from '@overture-os/ui';
import { useEffect } from 'react';
import { MessageSquareText } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { Document } from '@overture-os/contracts';
import { WebDocumentPlatform } from '@/features/chat/cards/web-document-platform';
import { PageContainer } from '@/components/page-container';
import { PageHeader } from '@/components/page-header';
import { ThreadNotice } from '@/components/thread-notice';
import { BlockFieldRoom } from '@/features/chat/block-editor/block-field-room';
import {
  isBeingWritten,
  isEditable,
  takesComments,
} from '@/features/chat/cards/document-access';
import {
  useCopyText,
  useDocumentView,
  Writing,
  type DocumentView,
} from '@/features/chat/cards/document-view';
import { useSpaceFilter } from '@/hooks/use-space-filter';
import { isNotFound } from '@/lib/admin-errors';
import { focusShellTarget } from '@/lib/focus';
import { documentPath, spacePath } from '@/lib/shell-route';
import { saveDocumentText } from './item-actions';
import { ItemHeaderActions, OwnerHeaderActions } from './item-header';
import { ItemPageLoading } from './item-page-loading';

/** A document's page: what the viewer may do with it in the header, the document and its comments under it. */
export function DocumentPage({ documentId }: { documentId: number }) {
  return (
    <WebDocumentPlatform>
      <DocumentPageBody documentId={documentId} />
    </WebDocumentPlatform>
  );
}
function DocumentPageBody({ documentId }: { documentId: number }) {
  const t = useTranslations('space');
  const filter = useSpaceFilter();
  const draftKey = documentPath(documentId);
  const {
    resource: { data, status, error, reload },
    lost,
    openVersions,
    leave,
    comments,
    commentsRef,
    returnRef,
    content,
  } = useDocumentView({ documentId, draftKey });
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
    <PageContainer variant={takesComments(data) ? 'wide' : 'narrow'}>
      <PageHeader
        title={data.title}
        parents={[{ title: t('title'), href: spacePath(filter) }]}
        oneLine
        badge={isBeingWritten(data) ? <Writing /> : undefined}
      >
        {!lost && (
          <Actions
            document={data}
            openVersions={openVersions}
            leave={leave}
            comments={comments}
            commentsRef={commentsRef}
            menuRef={returnRef}
          />
        )}
      </PageHeader>
      <div data-page className="group/document flex min-w-0 flex-1 flex-col">
        {data.access !== 'owner' && <RecipientLines document={data} />}
        {content}
      </div>
    </PageContainer>
  );
}

/** Whose document it is and what the viewer may do; what a run still writes comes only with another visit. */
function RecipientLines({
  document: { owner, access, updatedAt, writing },
}: {
  document: Exclude<Document, { access: 'owner' }>;
}) {
  const t = useTranslations('space.page');
  const format = useFormatter();
  const lines = (
    <div className="text-muted-foreground text-caption">
      <p>
        {t('recipient', {
          owner: owner.name,
          level: t(`level.${access}`),
          time: format.dateTime(new Date(updatedAt), 'dayTime'),
        })}
      </p>
      {writing && <p>{t('stillWriting')}</p>}
    </div>
  );
  // The text of an editor has its blocks' field at the side: the lines start where it does.
  return access === 'edit' ? <BlockFieldRoom>{lines}</BlockFieldRoom> : lines;
}

function Actions({
  document,
  openVersions,
  leave,
  comments,
  commentsRef,
  menuRef,
}: Pick<DocumentView, 'openVersions' | 'leave' | 'comments' | 'commentsRef'> & {
  document: Document;
  menuRef: DocumentView['returnRef'];
}) {
  const t = useTranslations('agents.documents');
  const tChat = useTranslations('chat');
  const copyText = useCopyText();
  const { title, text } = document;
  const menu = [
    ...(isEditable(document)
      ? [{ label: t('versions.open'), run: openVersions }]
      : []),
    { label: tChat('copy'), run: () => copyText(text) },
  ];
  const download = (): void => saveDocumentText(title, text);
  return (
    <div className="flex items-center gap-2">
      {comments !== null && (
        <Button
          ref={commentsRef}
          variant="outline"
          size="sm"
          aria-label={t('comments.button', { count: comments.count })}
          onClick={comments.open}
        >
          <MessageSquareText aria-hidden className="md:hidden" />
          <span className="max-md:hidden">
            {t('comments.button', { count: comments.count })}
          </span>
          <span className="md:hidden">{comments.count}</span>
        </Button>
      )}
      {document.access === 'owner' ? (
        <OwnerHeaderActions
          item={{
            kind: 'document',
            id: String(document.id),
            title,
            noun: 'document',
          }}
          threadId={document.threadId}
          menu={menu}
          menuRef={menuRef}
          onDownload={download}
          // The edit of a deleted document has nowhere to go: leaving asks nothing.
          onDeleted={leave}
        />
      ) : (
        <ItemHeaderActions
          title={title}
          menu={menu}
          menuRef={menuRef}
          onDownload={download}
        />
      )}
    </div>
  );
}
