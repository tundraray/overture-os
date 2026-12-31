'use client';

import { Fragment, useId, type ReactNode } from 'react';

import type { AdminFormId } from '@overture-os/client';
import {
  DataTable,
  resourceTableState,
  settingsHeading,
  type Resource,
} from '@overture-os/ui';

type SettingsSectionProps<Settings> = {
  anchor: AdminFormId;
  title: string;
  loadFailed: string;
  settings: Resource<Settings>;
  /** The form over the read settings. */
  children: (settings: Settings) => ReactNode;
};

/** A block of settings in the panel: its heading, the state of its read, then its form. */
export function SettingsSection<Settings extends { updatedAt: string | null }>({
  anchor,
  title,
  loadFailed,
  settings,
  children,
}: SettingsSectionProps<Settings>) {
  const headingId = useId();
  const data = settings.data;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2
        id={headingId}
        {...settingsHeading(anchor)}
        className="text-heading font-semibold outline-none"
      >
        {title}
      </h2>
      {data === undefined ? (
        <DataTable
          caption={title}
          columns={[]}
          state={resourceTableState(settings, loadFailed)}
        />
      ) : (
        // Every save moves `updatedAt`: the new read starts the form from the values the server now holds.
        <Fragment key={data.updatedAt ?? 'defaults'}>{children(data)}</Fragment>
      )}
    </section>
  );
}
