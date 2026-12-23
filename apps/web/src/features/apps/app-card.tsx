'use client';

import { useEffect, useState } from 'react';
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
import { useShellServices } from '@/lib/shell/shell-services';
import { AppPreview } from './app-preview';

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
 * `null` — the list read after the success does not hold the app; `undefined` — not read yet. A saved card shows its
 * own version until the list catches up with it (`caughtUp`), then the list's, which is lower after a rollback.
 */
export function appCardView(
  { appId, stage, saved }: AppBuildData,
  live: RecordSummary | null | undefined,
  caughtUp: boolean,
): AppCardView {
  if (appId !== null && live === null)
    return { state: 'gone', line: { key: 'unavailable' } };
  const openVersion = live?.version ?? saved?.version;
  switch (stage) {
    case 'building':
    case 'fixing':
      return { state: 'working', line: { key: stage } };
    case 'saved':
      return {
        state: 'default',
        line: {
          key: saved?.edited === true ? 'changed' : 'saved',
          version: caughtUp ? openVersion : (saved?.version ?? openVersion),
        },
      };
    case 'not_saved':
    case 'stopped': {
      if (appId === null)
        return {
          state: 'failed',
          line: { key: stage === 'stopped' ? 'buildStopped' : 'notBuilt' },
        };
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

/**
 * Whether the library list has been read after the success that saved version `saved`: it held that version or a newer
 * one, or the one more read asked for here has brought a lower one. A failed read leaves the list behind.
 */
function useListCaughtUp(
  saved: number | null,
  listed: number | undefined,
): boolean {
  const { libraryIndex } = useShellServices();
  const [readFor, setReadFor] = useState<number | null>(null);
  if (saved !== null && readFor !== saved && (listed ?? 0) >= saved)
    setReadFor(saved);
  const behind =
    listed !== undefined &&
    saved !== null &&
    readFor !== saved &&
    listed < saved;
  useEffect(() => {
    if (!behind) return;
    void libraryIndex.refresh().then(() => {
      if (libraryIndex.getState().status !== 'error') setReadFor(saved);
    });
  }, [behind, saved, libraryIndex]);
  return saved !== null && readFor === saved;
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
  const caughtUp = useListCaughtUp(data.saved?.version ?? null, live?.version);
  const { state, line } = appCardView(data, live, caughtUp);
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
