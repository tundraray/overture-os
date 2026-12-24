'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import type { RecordSummary } from '@overture-os/contracts';
import {
  CompactCard,
  type CompactCardState,
  type OpenCard,
} from '@/features/chat/cards/compact-card';
import type {
  AppBuildData,
  AppPreviewSource,
} from '@/features/chat/feed/to-feed';
import {
  CollapsibleContent,
  CollapsibleRoot,
} from '@/components/collapsible-root';
import {
  RECORD_KIND_ICON,
  useLiveRecord,
} from '@/features/library/record-label';
import { logger } from '@/lib/logger';
import { useShellServices } from '@/lib/shell/shell-services';

/**
 * The app renderer is its own chunk, loaded with the first app a page shows; the card reads the same without its preview.
 * `loading` keeps the wait inside the card: without it the whole shell would be hidden until the chunk arrives.
 */
const AppPreview = dynamic(
  () =>
    import('./app-preview').then(
      (m) => m.AppPreview,
      (error: unknown) => {
        logger.warn('apps: preview not loaded', { error });
        return () => null;
      },
    ),
  { loading: () => null },
);

type AppCardLine =
  | 'building'
  | 'fixing'
  | 'saved'
  | 'changed'
  | 'changeNotSaved'
  | 'changeStopped'
  | 'notBuilt'
  | 'buildStopped'
  | 'unavailable';

/** What the card shows: its state and its line — null while the open version is not known yet. */
export type AppCardView = {
  state: CompactCardState;
  line: { key: AppCardLine; version?: number } | null;
};

/**
 * The card's state from its build group and the app's row in `libraryIndex`: `live`
 * `null` — the list read after the success does not hold the app; `undefined` — not read yet. A saved card names the
 * version its own call made, whichever version is active; an unsaved change names the open one.
 */
export function appCardView(
  { appId, stage, saved }: AppBuildData,
  live: RecordSummary | null | undefined,
): AppCardView {
  if (appId !== null && live === null)
    return { state: 'gone', line: { key: 'unavailable' } };
  switch (stage) {
    case 'building':
    case 'fixing':
      return { state: 'working', line: { key: stage } };
    case 'saved':
      return {
        state: 'default',
        line: {
          key: saved?.edited === true ? 'changed' : 'saved',
          version: saved?.version,
        },
      };
    case 'not_saved':
    case 'stopped': {
      if (appId === null)
        return {
          state: 'failed',
          line: { key: stage === 'stopped' ? 'buildStopped' : 'notBuilt' },
        };
      const openVersion = live?.version ?? saved?.version;
      if (openVersion === undefined) return { state: 'loading', line: null };
      return {
        state: 'failed',
        line: {
          key: stage === 'stopped' ? 'changeStopped' : 'changeNotSaved',
          version: openVersion,
        },
      };
    }
  }
}

/** Reads the library list once more when it holds a lower version than the call saved, so the open tab follows. */
function useListCatchUp(
  saved: number | undefined,
  listed: number | undefined,
): void {
  const { libraryIndex } = useShellServices();
  const behind = saved !== undefined && listed !== undefined && listed < saved;
  useEffect(() => {
    if (behind) void libraryIndex.refresh();
  }, [behind, saved, libraryIndex]);
}

/**
 * The app card of a build group: the app's name and the group's line.
 * «Открыть» opens the app's tab in its current version and exists once the app has an id.
 */
export function AppCard({
  data,
  onOpen,
}: {
  data: AppBuildData;
  onOpen: OpenCard;
}) {
  const t = useTranslations('apps.card');
  const live = useLiveRecord(data.appId);
  useListCatchUp(data.saved?.version, live?.version);
  const { state, line } = appCardView(data, live);
  const name = data.name ?? live?.name ?? t('unnamed');
  return (
    <CompactCard
      Icon={RECORD_KIND_ICON.app}
      name={name}
      line={
        line === null
          ? null
          : t(
              line.key,
              line.version === undefined ? {} : { version: line.version },
            )
      }
      state={state}
      onOpen={onOpen}
    >
      <PreviewRows preview={data.preview} />
    </CompactCard>
  );
}

/**
 * The preview under the card's lines while the chat writes the program; when the turn ends it collapses in 150 ms,
 * at once under reduced motion, still showing the last program it drew.
 */
function PreviewRows({ preview }: { preview: AppPreviewSource | null }) {
  const [shown, setShown] = useState(preview);
  if (preview !== null && preview !== shown) setShown(preview);
  return (
    <CollapsibleRoot open={preview !== null}>
      <CollapsibleContent className="data-closed:animate-collapsible-up overflow-hidden [--tw-duration:var(--duration-fast)] motion-reduce:animate-none">
        {shown !== null && <AppPreview source={shown} />}
      </CollapsibleContent>
    </CollapsibleRoot>
  );
}
