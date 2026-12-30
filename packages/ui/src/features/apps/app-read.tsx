'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import type { RecordDetail } from '@overture-os/contracts';
import { appsApi, libraryApi } from '@overture-os/client';
import { useReadErrors } from '../../read-errors';
import { useResource, type Resource } from '../../use-resource';
import { useLiveRecord } from '../library/record-label';
import { useShellServices } from '../../lib/shell/shell-services';

/**
 * An app as its host opens it, with whether the viewer consented to this version; always for one's own app and for a
 * shipped plugin's, which asks no consent.
 */
export type AppRecord = Extract<RecordDetail, { kind: 'app' }> & {
  consented: boolean;
};

/** A record that is not an app reads as `null`; a colleague's app reads the viewer's consent in the same load. */
async function readApp(id: string): Promise<AppRecord | null> {
  const record = await libraryApi.get(id);
  if (record.kind !== 'app') return null;
  if (record.mine || record.plugin !== null)
    return { ...record, consented: true };
  const { consented } = await appsApi.consentState(id);
  return { ...record, consented };
}

/** The read before the library list has given the app's version. */
const LIST_PENDING: Resource<AppRecord | null> = {
  status: 'loading',
  data: undefined,
  error: undefined,
  reload: () => {},
};

/**
 * The app as its tab and its page show it: read with its id and the current version of
 * `libraryIndex` as the key, so a new version in the store reads it and the viewer's consent to it again.
 * While a new version is read the previous one stays on screen, and the new one is announced once.
 */
export function AppRead({
  id,
  children,
}: {
  id: string;
  children: (read: Resource<AppRecord | null>) => ReactNode;
}) {
  const { libraryIndex } = useShellServices();
  const listPending = useStore(
    libraryIndex,
    (state) => state.records === null && state.status !== 'error',
  );
  const version = useLiveRecord(id)?.version;

  useEffect(() => {
    void libraryIndex.refresh();
  }, [libraryIndex]);

  // The key needs the list's version; a list that failed to read leaves the app to answer for itself.
  if (listPending) return children(LIST_PENDING);
  return (
    <AppVersionRead id={id} version={version}>
      {children}
    </AppVersionRead>
  );
}

function AppVersionRead({
  id,
  version,
  children,
}: {
  id: string;
  version: number | undefined;
  children: (read: Resource<AppRecord | null>) => ReactNode;
}) {
  const read = useResource(
    () => readApp(id),
    `${id}:${version ?? ''}`,
    'apps',
    useReadErrors(),
  );
  const [shown, setShown] = useState<AppRecord | null | undefined>(undefined);
  if (read.data !== undefined && read.data !== shown) setShown(read.data);
  useNewVersionAnnouncement(read.data ?? null);
  return children(
    read.status === 'loading' && read.data === undefined
      ? { ...read, data: shown }
      : read,
  );
}

/** A version of the same app newer than the one shown before is announced once; the first read is not. */
function useNewVersionAnnouncement(record: AppRecord | null) {
  const { announcer } = useShellServices();
  const seen = useRef<number | null>(null);
  const version = record?.version ?? null;
  const name = record?.name ?? '';
  useEffect(() => {
    if (version === null) return;
    const previous = seen.current;
    seen.current = version;
    if (previous !== null && version > previous)
      announcer.getState().announce('apps.tab.updated', { name, version });
  }, [announcer, name, version]);
}
