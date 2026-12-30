'use client';

import { threadPath } from '@overture-os/contracts';
import { useId, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useFormatter, useTranslations } from 'use-intl';
import type { ProjectView, ThreadListItem } from '@overture-os/contracts';
import { Button } from '../../button';
import { ConversationStateLabel } from '../../conversation-state';
import { formatListTime } from '../../formats';
import { ButtonRow, LinkRow } from '../../link-row';
import { useOpenTab } from '../chat/feed/feed-context';

/** Rows shown at first and added by each "Show more". */
const ROWS_STEP = 20;

/** The user's conversations of the project and its documents he may read, both from the last changed. */
export function ProjectLists({ project }: { project: ProjectView }) {
  const t = useTranslations('projects.lists');
  const { threads, documents } = project;
  return (
    <>
      <RowsSection
        title={
          threads.length === 0
            ? t('chatsEmpty')
            : t('chats', { count: threads.length })
        }
        rows={threads.map((thread) => (
          <ThreadRow key={thread.id} thread={thread} />
        ))}
        empty={t('noChats')}
      />
      {documents.length > 0 && (
        <RowsSection
          title={t('documents', { count: documents.length })}
          rows={documents.map((document) => (
            <DocumentRow key={document.id} document={document} />
          ))}
        />
      )}
    </>
  );
}

function RowsSection({
  title,
  rows,
  empty,
}: {
  title: string;
  rows: readonly ReactNode[];
  empty?: string;
}) {
  const t = useTranslations('projects.lists');
  const headingId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const [shown, setShown] = useState(ROWS_STEP);
  const showMore = (): void => {
    flushSync(() => setShown(shown + ROWS_STEP));
    listRef.current?.children[shown]
      ?.querySelector<HTMLElement>('a, button')
      ?.focus();
  };
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2
        id={headingId}
        className="flex min-h-8 items-center px-1 text-ui font-medium tabular-nums"
      >
        {title}
      </h2>
      {rows.length === 0 ? (
        <p className="px-1 text-caption text-muted-foreground">{empty}</p>
      ) : (
        <ul ref={listRef} className="flex flex-col">
          {rows.slice(0, shown)}
        </ul>
      )}
      {rows.length > shown && (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          onClick={showMore}
        >
          {t('showMore')}
        </Button>
      )}
    </section>
  );
}

function ThreadRow({ thread }: { thread: ThreadListItem }) {
  const tThread = useTranslations('shell.thread');
  const format = useFormatter();
  const trimmed = thread.title?.trim() ?? '';
  const title = trimmed === '' ? tThread('untitled') : trimmed;
  const time = formatListTime(format, thread.updatedAt);
  return (
    <LinkRow href={threadPath(thread.id)}>
      <span className="sr-only">
        {title}
        {thread.state !== null && tThread(`stateMark.${thread.state}`)}, {time}
      </span>
      {thread.state !== null && (
        <ConversationStateLabel
          state={thread.state}
          label={tThread(`state.${thread.state}`)}
        />
      )}
      <span aria-hidden className="truncate text-ui text-foreground">
        {title}
      </span>
      <span aria-hidden className="text-caption text-muted-foreground">
        {time}
      </span>
    </LinkRow>
  );
}

/** Opens the document in the panel beside the page, with the actions of the user's level. */
function DocumentRow({
  document,
}: {
  document: ProjectView['documents'][number];
}) {
  const t = useTranslations('projects.lists');
  const format = useFormatter();
  const openTab = useOpenTab('document');
  const { id, title, description, owner, updatedAt } = document;
  return (
    <ButtonRow
      onClick={(button) =>
        openTab?.({ kind: 'document', documentId: id, name: title }, button)
      }
    >
      <span className="truncate text-ui text-foreground">{title}</span>
      {description !== '' && (
        <span className="truncate text-caption text-muted-foreground">
          {description}
        </span>
      )}
      <span className="truncate text-caption text-muted-foreground">
        {t('documentLine', {
          author: owner.name,
          time: formatListTime(format, updatedAt),
        })}
      </span>
    </ButtonRow>
  );
}
