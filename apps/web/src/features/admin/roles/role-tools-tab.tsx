'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

import { adminRecordPath } from '@overture-os/client';
import {
  toolCoverage,
  type RoleLevel,
  type RoleLevels,
  type RoleServerLevel,
} from '@overture-os/contracts';
import {
  DataTable,
  FormNote,
  FormWarning,
  LoadError,
  type DataTableColumn,
  type DataTableRow,
  type Resource,
} from '@overture-os/ui';

import { adminApi } from '@/features/admin/admin-api';
import { useResource } from '@/hooks/use-resource';
import { LevelTotal, ServerName } from '../levels/level-select';
import { ROLE_LEVEL_TABLE } from '../levels/level-table';
import { NoServers } from '../levels/no-servers';
import {
  coverageTool,
  NO_ROLE_LEVEL,
  ROLE_LEVELS,
  roleGives,
  rolePickStart,
  samePicked,
} from '../levels/role-coverage';
import { ServerLevelTable } from '../levels/server-level-table';
import { ToolPicker } from '../levels/tool-picker';
import {
  useLevelDraft,
  type DraftRow,
  type LevelDraft,
} from '../levels/use-level-draft';

/** The query parameter that opens a role's "Tools" on one server's row (access-levels C3 web, addresses). */
const SERVER_PARAM = 'server';

/**
 * The only way the deep link «a role's "Tools" with a server's row opened» is built:
 * `/admin/roles/<id>?server=<name>` — the server page's "Choose tools" (ST-02) leads here.
 */
export const roleToolsServerPath = (roleId: string, server: string): string =>
  `${adminRecordPath('roles', roleId)}?${new URLSearchParams({ [SERVER_PARAM]: server }).toString()}`;

/** The server the address asks to open, read once when the tab mounts: it is where the administrator came in. */
const linkedServer = (): string | null =>
  new URLSearchParams(window.location.search).get(SERVER_PARAM);

type RoleDraft = LevelDraft<RoleLevel, readonly string[]>;

const rowsOf = (levels: RoleLevels): DraftRow<RoleLevel, readonly string[]>[] =>
  levels.servers.map((row) => ({
    key: row.server,
    value: { level: row.level, marks: row.picked },
  }));

export type RoleLevelsState = {
  read: Resource<RoleLevels>;
  /** The servers as last saved: the save's answer, otherwise the read. */
  servers: readonly RoleServerLevel[] | undefined;
  draft: RoleDraft;
};

/**
 * The role's levels and their draft, owned by the role's page and not by the tab, so switching tabs keeps unsaved
 * changes and the opened rows (access-levels KD-7).
 */
export function useRoleLevels(roleId: string): RoleLevelsState {
  const read = useResource(
    () => adminApi.roles.levels(roleId),
    `role-levels:${roleId}`,
  );
  const { shown, draft } = useLevelDraft<
    RoleLevels,
    RoleLevel,
    readonly string[]
  >({
    read: read.data,
    rowsOf,
    blank: NO_ROLE_LEVEL,
    sameMarks: samePicked,
    startPick: (key, from, levels) =>
      rolePickStart(
        levels?.servers.find((server) => server.server === key)?.tools ?? null,
        from.level,
      ),
    save: (changed) =>
      adminApi.roles.saveLevels(roleId, {
        // Marks of a level left behind stay in the draft's memory; only `pick` sends them.
        servers: changed.map(({ key, value }) => ({
          server: key,
          level: value.level,
          picked: value.level === 'pick' ? [...value.marks] : [],
        })),
      }),
    logEvent: 'admin: role levels',
  });
  return { read, servers: shown?.servers, draft };
}

type RoleToolsTabProps = {
  /** The role's name as the page shows it. */
  roleName: string;
  builtinKind: 'super_admin' | 'everyone' | null;
  levels: RoleLevelsState;
};

/** UXRD LV-01–LV-04: the role's "Tools" — the level editor, or the read-only summary of "Super administrator". */
export function RoleToolsTab({
  roleName,
  builtinKind,
  levels,
}: RoleToolsTabProps) {
  const t = useTranslations('admin.roles.tools');
  const tLevels = useTranslations('admin.levels');
  const { read, servers } = levels;
  const caption = t('caption', { role: roleName });

  if (read.status === 'error' && servers === undefined)
    return <LoadError message={t('loadFailed')} onRetry={read.reload} />;
  if (servers === undefined)
    return (
      <DataTable
        caption={caption}
        columns={[
          { header: tLevels('column.server') },
          { header: tLevels('column.access') },
          { header: tLevels('column.total') },
        ]}
        state={{ status: 'loading' }}
      />
    );
  if (servers.length === 0)
    return (
      <NoServers
        title={t('noServers')}
        before={t('noServersBefore')}
        link={t('noServersLink')}
        after={t('noServersAfter')}
      />
    );
  if (builtinKind === 'super_admin')
    return <SuperAdminSummary caption={caption} servers={servers} />;
  return (
    <div className="flex flex-col gap-3">
      {builtinKind === 'everyone' && (
        <FormWarning>{t('everyoneWarning')}</FormWarning>
      )}
      <p className="text-body text-muted-foreground">{t('description')}</p>
      <RoleLevelTable
        caption={caption}
        servers={servers}
        draft={levels.draft}
      />
    </div>
  );
}

/**
 * LV-04: what "Super administrator" gets — every tool of an enabled server except the ones switched off for
 * everyone, by the coverage rule; a server that does not work for agents reads its badge and «—».
 */
function SuperAdminSummary({
  caption,
  servers,
}: {
  caption: string;
  servers: readonly RoleServerLevel[];
}) {
  const t = useTranslations('admin.roles.tools');
  const tLevels = useTranslations('admin.levels');
  const gives = (server: RoleServerLevel) => {
    if (server.status !== 'enabled' || server.tools === null) return null;
    const n = server.tools.filter(
      (tool) =>
        toolCoverage({
          tool: coverageTool(tool),
          superAdmin: true,
          roles: [],
          personal: { level: 'none', marks: [] },
        }).state === 'available',
    ).length;
    return n === 0 ? null : { n, total: server.tools.length };
  };
  const columns: readonly DataTableColumn[] = [
    { header: tLevels('column.server') },
    { header: tLevels('column.total') },
  ];
  const rows: DataTableRow[] = servers.map((server) => ({
    key: server.server,
    name: server.server,
    href: adminRecordPath('servers', server.server),
    cells: [
      <ServerName key="name" name={server.server} status={server.status} />,
      <LevelTotal key="total" gives={gives(server)} />,
    ],
  }));
  return (
    <div className="flex flex-col gap-3">
      <FormNote>{t('superAdmin')}</FormNote>
      <DataTable
        caption={caption}
        columns={columns}
        state={{ status: 'ready', rows }}
      />
    </div>
  );
}

/**
 * The role's level on every server; the picked tools open under a row at "Selected". The deep link opens its server's
 * row and puts the focus on its level choice.
 */
function RoleLevelTable({
  caption,
  servers,
  draft,
}: {
  caption: string;
  servers: readonly RoleServerLevel[];
  draft: RoleDraft;
}) {
  const t = useTranslations('admin.levels');
  const tableRef = useRef<HTMLTableElement>(null);
  const [linked] = useState(linkedServer);
  const { setExpanded } = draft;

  // The panel focuses the page's `h1` on the frame the page appears (`AdminScreen`), so the choice takes it a
  // frame later.
  useEffect(() => {
    if (linked === null) return;
    setExpanded(linked, true);
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() =>
        tableRef.current
          ?.querySelector<HTMLElement>(
            `tr[data-server="${CSS.escape(linked)}"] [role="combobox"]`,
          )
          ?.focus(),
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [linked, setExpanded]);

  return (
    <ServerLevelTable
      tableRef={tableRef}
      caption={caption}
      servers={servers}
      draft={draft}
      table={ROLE_LEVEL_TABLE}
      widths={{ total: 'w-28' }}
      level={{
        header: t('column.access'),
        labelOf: (server) => t('accessName.server', { server }),
        variant: 'role',
        levels: ROLE_LEVELS,
      }}
      gives={(server, value) => roleGives(server.tools, value)}
      granted={(_server, value) => value.level !== 'none'}
      canExpand={(server, value) =>
        value.level === 'pick' && server.tools !== null
      }
      picker={(server, value, slot) => (
        <ToolPicker
          {...slot}
          tools={server.tools ?? []}
          picked={value.marks}
          savedPicked={server.level === 'pick' ? server.picked : []}
          onPickedChange={(picked) => draft.setMarks(server.server, picked)}
        />
      )}
      onDiscard={() => {
        draft.discard();
        draft.collapseAll();
      }}
    />
  );
}
