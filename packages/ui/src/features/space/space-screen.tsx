'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LoaderCircle, PlusIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import {
  SpaceFilterSchema,
  type SpaceFilter,
  type SpaceGroup,
  type SpaceItem,
} from '@overture-os/contracts';
import { usePagedResource } from '../../use-resource';
import { useSpaceFilter } from '../../lib/shell/use-space-filter';
import { SpaceCard } from './space-card';
import { spaceApi, spacePath } from '@overture-os/client';
import { useAppPlatform } from '../../app-platform';
import { useReadErrors } from '../../read-errors';
import { useReloadOnReconnect } from '../../lib/shell/use-reload-on-reconnect';
import { Button } from '../../button';
import { Segments } from '../../segments';
import { PageContainer } from '../../page-container';
import { focusShellTarget } from '../../focus';
import { useInChat } from '../library/use-in-chat';
import { useShellServices } from '../../lib/shell/shell-services';
import { PageHeader } from '../../page-header';
import { CardGrid } from '../library/record-card';
import { LoadingGroups, RecordGroup } from '../library/record-group';

const itemKey = ({ kind, id }: SpaceItem): string => `${kind}:${id}`;

/** One group under the filter; an item the viewer deletes leaves at once, the others keep their places. */
function useSpaceGroup(group: SpaceGroup, filter: SpaceFilter) {
  const resource = usePagedResource<SpaceItem>(
    (cursor) => spaceApi.page({ group, filter, cursor: cursor ?? undefined }),
    filter,
    'space',
    useReadErrors(),
  );
  useReloadOnReconnect(resource);
  const { items, total, ...paged } = resource;
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(new Set());
  const shown = items.filter((item) => !deleted.has(itemKey(item)));
  return {
    ...paged,
    items: shown,
    total: (total ?? 0) - (items.length - shown.length),
    drop: (item: SpaceItem) =>
      setDeleted((before) => new Set([...before, itemKey(item)])),
  };
}

type Group = ReturnType<typeof useSpaceGroup>;

/** "Space": everything the agents made for the viewer, and what colleagues opened to him. */
export function SpaceScreen() {
  const t = useTranslations('space');
  const { navigate, logger } = useAppPlatform();
  const inChat = useInChat();
  const { libraryIndex } = useShellServices();
  const filter = useSpaceFilter();
  const askInChat = () => inChat({ text: t('askTemplate') });

  useEffect(() => {
    focusShellTarget('page-title', logger);
    // The cards of the viewer's apps take what may be done to them from the library's list.
    void libraryIndex.refresh();
  }, [libraryIndex, logger]);
  useReloadOnReconnect({ reload: libraryIndex.refresh });

  return (
    <PageContainer variant="wide">
      <PageHeader title={t('title')} oneLine>
        <Button
          variant="outline"
          size="sm"
          onClick={askInChat}
          className="hidden md:inline-flex"
        >
          {t('askInChat')}
        </Button>
        {/* Below 768 px the header keeps only the icon. */}
        <Button
          variant="outline"
          size="icon"
          aria-label={t('askInChat')}
          onClick={askInChat}
          className="md:hidden"
        >
          <PlusIcon aria-hidden />
        </Button>
      </PageHeader>
      <Segments
        aria-label={t('filter.label')}
        items={SpaceFilterSchema.options.map((value) => ({
          value,
          label: t(`filter.${value}`),
        }))}
        value={filter}
        onChange={(next) => navigate(spacePath(next), { replace: true })}
        className="flex flex-wrap gap-1"
      />
      <Groups filter={filter} onAskInChat={askInChat} />
    </PageContainer>
  );
}

function Groups({
  filter,
  onAskInChat,
}: {
  filter: SpaceFilter;
  onAskInChat: () => void;
}) {
  const t = useTranslations('space');
  const tLibrary = useTranslations('library');
  const mine = useSpaceGroup('mine', filter);
  const shared = useSpaceGroup('shared', filter);

  if (mine.status === 'loading' || shared.status === 'loading')
    return <LoadingGroups label={t('loading')} titles={[t('mine')]} />;
  const sharedShown = shared.status === 'error' || shared.items.length > 0;
  const nothing = filter === 'all' ? null : t(`none.${filter}`);
  return (
    <>
      <p role="status" className="sr-only">
        {[
          tLibrary('screen.groupCount', {
            title: t('mine'),
            count: mine.total,
          }),
          ...(sharedShown
            ? [
                tLibrary('screen.groupCount', {
                  title: t('shared'),
                  count: shared.total,
                }),
              ]
            : []),
        ].join(', ')}
      </p>
      <GroupSection title={t('mine')} group={mine}>
        {nothing === null ? (
          <div className="flex flex-col items-start gap-2 py-3 text-ui">
            <p>{t('empty')}</p>
            <p className="text-muted-foreground">{t('emptyHint')}</p>
            <Button variant="outline" size="sm" onClick={onAskInChat}>
              {t('askInChat')}
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground py-3 text-ui">{nothing}</p>
        )}
      </GroupSection>
      {sharedShown && <GroupSection title={t('shared')} group={shared} />}
    </>
  );
}

/** A group's cards, the next portion by a press, and its own error; `children` stand in when it has no items. */
function GroupSection({
  title,
  group,
  children,
}: {
  title: string;
  group: Group;
  children?: ReactNode;
}) {
  const t = useTranslations('space');
  const ref = useRef<HTMLDivElement>(null);
  /** The card whose name takes focus once the list has changed; the heading does when there is none. */
  const [focusAt, setFocusAt] = useState<number | null>(null);
  const { items, total } = group;

  useEffect(() => {
    if (focusAt === null || group.loadingMore) return;
    const section = ref.current;
    const card = section?.querySelectorAll('ul > li')[focusAt];
    (
      card?.querySelector('a') ?? section?.querySelector<HTMLElement>('h2')
    )?.focus();
    // Focus moves once per press.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFocusAt(null);
  }, [focusAt, items.length, group.loadingMore]);

  return (
    <div ref={ref}>
      <RecordGroup title={title} count={total}>
        {group.status === 'error' ? (
          <LoadError onRetry={group.reload} />
        ) : items.length === 0 ? (
          children
        ) : (
          <CardGrid>
            {items.map((item, index) => (
              <SpaceCard
                key={itemKey(item)}
                item={item}
                onDeleted={() => {
                  group.drop(item);
                  setFocusAt(index);
                }}
              />
            ))}
          </CardGrid>
        )}
        {group.loadMoreError !== undefined ? (
          <LoadError onRetry={group.loadMore} />
        ) : (
          group.nextCursor !== null && (
            <Button
              variant="outline"
              size="sm"
              className="mt-2 self-center"
              aria-busy={group.loadingMore || undefined}
              onClick={() => {
                setFocusAt(items.length);
                group.loadMore();
              }}
            >
              {group.loadingMore && (
                <LoaderCircle aria-hidden className="animate-spin" />
              )}
              {t('showMore')}
            </Button>
          )
        )}
      </RecordGroup>
    </div>
  );
}

function LoadError({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('space');
  return (
    <div role="alert" className="flex items-center gap-3 py-3 text-ui">
      {t('failed')}
      <Button variant="outline" size="sm" onClick={onRetry}>
        {t('retry')}
      </Button>
    </div>
  );
}
