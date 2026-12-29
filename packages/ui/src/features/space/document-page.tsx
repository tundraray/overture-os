'use client';

import { useEffect } from 'react';
import { MessageSquareText } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';
import type { Document } from '@overture-os/contracts';
import { useSpaceFilter } from '../../lib/shell/use-space-filter';
import { saveDocumentText } from './item-actions';
import { ItemHeaderActions, OwnerHeaderActions } from './item-header';
import { ItemPageLoading } from './item-page-loading';
import { documentPath, spacePath } from '@overture-os/client';
import { useAppPlatform } from '../../app-platform';
import { Button } from '../../button';
import { BlockFieldRoom } from '../../documents/block-editor/block-field-room';
import {
  isBeingWritten,
  isEditable,
  takesComments,
} from '../../documents/document-access';
import {
  useCopyText,
  useDocumentView,
  Writing,
  type DocumentView,
} from '../../documents/document-view';
import { PageContainer } from '../../page-container';
import { isNotFound } from '../../admin-errors';
import { focusShellTarget } from '../../focus';
import { PageHeader } from '../../page-header';
import { ThreadNotice } from '../../thread-notice';

/** A document's page: what the viewer may do with it in the header, the document and its comments under it. */
export function DocumentPage({ documentId }: { documentId: number }) {
  const t = useTranslations('space');
  const filter = useSpaceFilter();
  const { navigate, logger } = useAppPlatform();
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
  } = useDocumentView({
    documentId,
    draftKey,
    // The page of a deleted document gives its place to the list.
    onLeave: () => navigate(spacePath(), { replace: true }),
  });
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
