'use client';

import type { AdminSection } from '@overture-os/client';

import { DataTable, resourceTableState } from './data-table';
import { useAdminTitles } from './lib/shell/use-admin-titles';
import { PageHeader } from './page-header';
import { type Resource } from './use-resource';

type RecordPlaceholderProps = {
  section: AdminSection;
  /** The record's read, not answered yet or failed. */
  resource: Pick<Resource<unknown>, 'status' | 'reload'>;
  loadFailed: string;
};

/** A record page until its record is read: the section's title over the table's Loading or its load error. */
export function RecordPlaceholder({
  section,
  resource,
  loadFailed,
}: RecordPlaceholderProps) {
  const titles = useAdminTitles();
  const title = titles.section(section);
  return (
    <>
      <PageHeader title={title} area={titles.panel} />
      <DataTable
        caption={title}
        columns={[]}
        state={resourceTableState({ ...resource, data: undefined }, loadFailed)}
      />
    </>
  );
}
