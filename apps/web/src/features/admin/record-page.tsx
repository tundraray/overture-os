'use client';

import type { ReactNode } from 'react';

import type { AdminSection } from '@overture-os/client';
import {
  isNotFound,
  RecordPlaceholder,
  ThreadNotice,
  type Resource,
} from '@overture-os/ui';

type RecordPageProps<Data> = {
  section: AdminSection;
  record: Resource<Data>;
  loadFailed: string;
  /** The page over the read record. */
  children: (data: Data) => ReactNode;
};

/** A record's page: "Record not found" for a missing one, the section's title over Loading or the load error until it is read. */
export function RecordPage<Data>({
  section,
  record,
  loadFailed,
  children,
}: RecordPageProps<Data>) {
  if (isNotFound(record.error)) {
    return <ThreadNotice variant="record-not-found" section={section} />;
  }
  if (record.data === undefined) {
    return (
      <RecordPlaceholder
        section={section}
        resource={record}
        loadFailed={loadFailed}
      />
    );
  }

  return children(record.data);
}
