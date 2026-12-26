'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { FileTextIcon, ImageIcon, ImageOffIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { SpaceItem } from '@overture-os/contracts';
import { ShellLink } from '@/components/shell-link';
import { StateBadge } from '@/components/state-badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import {
  useAppOwnerActions,
  type OwnApp,
} from '@/features/apps/app-owner-actions';
import { fileKindIcon } from '@/features/chat/conversation-file';
import { useFileDownload } from '@/features/chat/open-file';
import { fileContentUrl } from '@/features/chat/threads-api-client';
import { GridCard, MenuTrigger } from '@/features/library/record-card';
import {
  RECORD_KIND_ICON,
  useLiveRecord,
} from '@/features/library/record-label';
import { useSpaceFilter } from '@/hooks/use-space-filter';
import { formatFileSize, formatListTime } from '@/i18n/formats';
import { appPath, documentPath, filePath, threadPath } from '@/lib/shell-route';
import { useDocumentDownload, useOwnerActions } from './item-actions';

type Item<K extends SpaceItem['kind']> = Extract<SpaceItem, { kind: K }>;

/** One item of Space; `onDeleted` takes the card out of the list. */
export function SpaceCard({
  item,
  onDeleted,
}: {
  item: SpaceItem;
  onDeleted: () => void;
}) {
  switch (item.kind) {
    case 'document':
      return <DocumentCard item={item} onDeleted={onDeleted} />;
    case 'file':
      return <FileCard item={item} onDeleted={onDeleted} />;
    case 'app':
      return <AppItemCard item={item} onDeleted={onDeleted} />;
  }
}

type CardProps<K extends SpaceItem['kind']> = {
  item: Item<K>;
  onDeleted: () => void;
};

function DocumentCard({ item, onDeleted }: CardProps<'document'>) {
  const t = useTranslations('space');
  const download = useDocumentDownload();
  const href = documentPath(item.id, useSpaceFilter());
  const save = () => void download(item.id, item.title);
  return (
    <GridCard
      Icon={FileTextIcon}
      href={href}
      name={
        <CardName item={item} noun="document" href={href}>
          {item.report && (
            <StateBadge variant="source">{t('report')}</StateBadge>
          )}
        </CardName>
      }
      menu={
        item.access === 'owner' ? (
          <OwnerMenu
            item={{
              kind: 'document',
              id: String(item.id),
              title: item.title,
              noun: 'document',
            }}
            href={href}
            threadId={item.threadId}
            onDownload={save}
            onDeleted={onDeleted}
          />
        ) : (
          <RecipientMenu title={item.title} href={href} onDownload={save} />
        )
      }
    >
      {item.description !== '' && <CardText>{item.description}</CardText>}
    </GridCard>
  );
}

function FileCard({ item, onDeleted }: CardProps<'file'>) {
  const tFormats = useTranslations('formats');
  const download = useFileDownload();
  const href = filePath(item.id, useSpaceFilter());
  const { id, title, mediaType, fileKind, size } = item;
  const noun = fileKind === 'image' ? 'image' : 'file';
  const save = () =>
    download({ id, name: title, mediaType, kind: fileKind, size });
  return (
    <GridCard
      Icon={noun === 'image' ? ImageIcon : fileKindIcon(title)}
      href={href}
      top={noun === 'image' ? <CardPicture fileId={id} /> : undefined}
      name={<CardName item={item} noun={noun} href={href} />}
      menu={
        item.access === 'owner' ? (
          <OwnerMenu
            item={{ kind: 'file', id, title, noun }}
            href={href}
            threadId={item.threadId}
            onDownload={save}
            onDeleted={onDeleted}
          />
        ) : (
          <RecipientMenu title={title} href={href} onDownload={save} />
        )
      }
    >
      {noun === 'file' && <CardText>{formatFileSize(tFormats, size)}</CardText>}
    </GridCard>
  );
}

/** An app is shared and deleted as a library record, so its owner's actions wait for the library's list. */
function AppItemCard({ item, onDeleted }: CardProps<'app'>) {
  const href = appPath(item.id, useSpaceFilter());
  const record = useLiveRecord(item.id);
  return (
    <GridCard
      Icon={RECORD_KIND_ICON.app}
      href={href}
      name={<CardName item={item} noun="app" href={href} />}
      menu={
        item.access === 'owner' && record != null ? (
          <OwnAppMenu record={record} href={href} onDeleted={onDeleted} />
        ) : (
          <CardMenu title={item.title} href={href} />
        )
      }
    >
      <CardText>{item.description}</CardText>
    </GridCard>
  );
}

/** The name, then the time; another's item says before it whose it is and what the viewer may do. */
function CardName({
  item,
  noun,
  href,
  children,
}: {
  item: SpaceItem;
  noun: 'document' | 'file' | 'image' | 'app';
  href: string;
  children?: ReactNode;
}) {
  const t = useTranslations('space');
  const tLevel = useTranslations('library.share.level');
  const format = useFormatter();
  const facts = [
    ...(item.access === 'owner' ? [] : [item.owner.name]),
    ...(item.kind === 'document' && item.access !== 'owner'
      ? [tLevel(item.access)]
      : []),
    formatListTime(format, item.updatedAt),
  ];
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <ShellLink
        href={href}
        className="text-foreground max-w-full self-start rounded-sm text-ui font-medium break-words hover:underline"
      >
        {item.title}
      </ShellLink>
      <span className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 gap-y-1 text-caption">
        {/* The icon shows the kind; only a screen reader hears it in words. */}
        <span className="sr-only">{t('kind', { kind: noun })} · </span>
        <span>{facts.join(' · ')}</span>
        {children}
      </span>
    </span>
  );
}

function CardText({ children }: { children: string }) {
  return (
    <p className="text-foreground line-clamp-3 text-ui break-words">
      {children}
    </p>
  );
}

/** The picture over the card, whole and not enlarged; the card's name names it. */
function CardPicture({ fileId }: { fileId: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div
      aria-hidden
      className="bg-surface-recessed -mx-4 -mt-3 mb-2 flex h-36 items-center justify-center border-b"
    >
      {failed ? (
        <ImageOffIcon className="text-muted-foreground size-6" />
      ) : (
        // The file's address on the API: next/image cannot fetch it with the session.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={fileContentUrl(fileId)}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          className="max-h-full max-w-full object-contain"
        />
      )}
    </div>
  );
}

/** The card's «⋯»: «Open» and what the viewer may do besides. */
function CardMenu({
  title,
  href,
  children,
}: {
  title: string;
  href: string;
  children?: ReactNode;
}) {
  const router = useRouter();
  const t = useTranslations('space.menu');
  return (
    <DropdownMenu>
      <MenuTrigger name={title} />
      <DropdownMenuContent align="end" className="w-auto min-w-45">
        <DropdownMenuItem onClick={() => router.push(href)}>
          {t('open')}
        </DropdownMenuItem>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RecipientMenu({
  onDownload,
  ...card
}: {
  title: string;
  href: string;
  onDownload: () => void;
}) {
  const t = useTranslations('space.menu');
  return (
    <CardMenu {...card}>
      <DropdownMenuItem onClick={onDownload}>{t('download')}</DropdownMenuItem>
    </CardMenu>
  );
}

function OwnerMenu({
  item,
  href,
  threadId,
  onDownload,
  onDeleted,
}: {
  item: Parameters<typeof useOwnerActions>[0];
  href: string;
  /** `null` — the conversation is deleted. */
  threadId: string | null;
  onDownload: () => void;
  onDeleted: () => void;
}) {
  const router = useRouter();
  const t = useTranslations('space.menu');
  const { share, remove, dialogs } = useOwnerActions(item, onDeleted);
  return (
    <>
      <CardMenu title={item.title} href={href}>
        {threadId !== null && (
          <DropdownMenuItem onClick={() => router.push(threadPath(threadId))}>
            {t('toConversation')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={share}>{t('share')}</DropdownMenuItem>
        <DropdownMenuItem onClick={onDownload}>
          {t('download')}
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={remove}>
          {t('delete')}
        </DropdownMenuItem>
      </CardMenu>
      {dialogs}
    </>
  );
}

function OwnAppMenu({
  record,
  href,
  onDeleted,
}: {
  record: OwnApp;
  href: string;
  onDeleted: () => void;
}) {
  const t = useTranslations('space.menu');
  const { refine, share, remove, dialogs } = useAppOwnerActions({
    record,
    onDeleted,
  });
  return (
    <>
      <CardMenu title={record.name} href={href}>
        <DropdownMenuItem onClick={refine}>{t('refine')}</DropdownMenuItem>
        <DropdownMenuItem onClick={share}>{t('share')}</DropdownMenuItem>
        {remove !== null && (
          <DropdownMenuItem variant="destructive" onClick={remove}>
            {t('delete')}
          </DropdownMenuItem>
        )}
      </CardMenu>
      {dialogs}
    </>
  );
}
