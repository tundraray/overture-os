'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Fragment } from 'react';

import {
  toolCoverage,
  type AccessSource,
  type LevelTool,
  type ToolMark,
  type UserLevel,
  type UserLevels,
  type UserServerLevel,
} from '@overture-os/contracts';
import {
  builtinRoleName,
  CAPTION,
  cn,
  DataTable,
  FormNote,
  LoadError,
  StateBadge,
  type Resource,
} from '@overture-os/ui';

import { adminApi } from '@/features/admin/admin-api';
import { useResource } from '@/hooks/use-resource';
import { USER_LEVEL_TABLE } from '../levels/level-table';
import { NoServers } from '../levels/no-servers';
import { coverageTool, rolePickStart } from '../levels/role-coverage';
import { ServerLevelTable } from '../levels/server-level-table';
import {
  PersonalToolPicker,
  type PickerSlot,
  type ToolAccess,
} from '../levels/tool-picker';
import {
  useLevelDraft,
  type DraftRow,
  type LevelDraft,
  type LevelValue,
} from '../levels/use-level-draft';

type Marks = readonly ToolMark[];
type UserLevelValue = LevelValue<UserLevel, Marks>;
type UserDraft = LevelDraft<UserLevel, Marks>;

const USER_LEVELS: readonly UserLevel[] = [
  'none',
  'read',
  'all',
  'pick',
  'denied',
];

const NO_USER_LEVEL: UserLevelValue = { level: 'none', marks: [] };

/** Marks compare as sets: each tool is marked once, so equal size and every mark found means equal. */
const sameMarks = (a: Marks, b: Marks): boolean =>
  a.length === b.length &&
  b.every((mark) =>
    a.some((other) => other.tool === mark.tool && other.effect === mark.effect),
  );

/**
 * The marks a personal "Selected" starts with (access-level-editor, the user's servers): what the role's start
 * would mark, "Allowed"; after "Denied" every tool "Denied".
 */
function personalPickStart(
  tools: readonly LevelTool[] | null,
  from: UserLevel,
): Marks {
  if (from === 'denied')
    return (tools ?? []).map((tool) => ({ tool: tool.name, effect: 'deny' }));
  return rolePickStart(tools, from).map((tool) => ({ tool, effect: 'allow' }));
}

const rowsOf = (levels: UserLevels): DraftRow<UserLevel, Marks>[] =>
  levels.servers.map((row) => ({
    key: row.server,
    value: { level: row.personal.level, marks: row.personal.marks },
  }));

export type UserLevelsState = {
  read: Resource<UserLevels>;
  /** The levels as last saved: the save's answer, otherwise the read. */
  shown: UserLevels | undefined;
  draft: UserDraft;
};

/**
 * The user's personal levels and their draft, owned by the user's page and not by the tab, so switching
 * tabs keeps unsaved changes and the opened rows (access-levels KD-7).
 */
export function useUserLevels(userId: string): UserLevelsState {
  const read = useResource(
    () => adminApi.users.levels(userId),
    `user-levels:${userId}`,
  );
  const { shown, draft } = useLevelDraft<UserLevels, UserLevel, Marks>({
    read: read.data,
    rowsOf,
    blank: NO_USER_LEVEL,
    sameMarks,
    startPick: (key, from, levels) =>
      personalPickStart(
        levels?.servers.find((server) => server.server === key)?.tools ?? null,
        from.level,
      ),
    save: (changed) =>
      adminApi.users.saveLevels(userId, {
        // Marks of a level left behind stay in the draft's memory; only `pick` sends them.
        servers: changed.map(({ key, value }) => ({
          server: key,
          level: value.level,
          marks: value.level === 'pick' ? [...value.marks] : [],
        })),
      }),
    logEvent: 'admin: user levels',
  });
  return { read, shown, draft };
}

/** What the coverage rule gives one tool of the server with the personal level on screen (access-levels KD-3). */
const coverageOf = (
  server: UserServerLevel,
  superAdmin: boolean,
  value: UserLevelValue,
  tool: LevelTool,
) =>
  toolCoverage({
    tool: coverageTool(tool),
    superAdmin,
    roles: server.roles.map((role) => ({
      roleId: role.id,
      level: role.level,
      picked: role.picked,
    })),
    personal: value,
  });

/** "Total": the tools the user gets on a working server; nothing, or a server that does not work, is «—». */
function userGives(
  server: UserServerLevel,
  superAdmin: boolean,
  value: UserLevelValue,
): { n: number; total: number } | null {
  if (server.status !== 'enabled' || server.tools === null) return null;
  const n = server.tools.filter(
    (tool) => coverageOf(server, superAdmin, value, tool).state === 'available',
  ).length;
  return n === 0 ? null : { n, total: server.tools.length };
}

type UserToolsTabProps = {
  /** The user's name as the page shows it. */
  userName: string;
  levels: UserLevelsState;
};

/** UXRD EA-01: the user's "Tools" — personal levels, effective access and where it comes from. */
export function UserToolsTab({ userName, levels }: UserToolsTabProps) {
  const t = useTranslations('admin.users.tools');
  const tLevels = useTranslations('admin.levels');
  const { read, shown } = levels;
  const caption = t('caption', { name: userName });

  if (read.status === 'error' && shown === undefined)
    return <LoadError message={t('loadFailed')} onRetry={read.reload} />;
  if (shown === undefined)
    return (
      <DataTable
        caption={caption}
        columns={[
          { header: tLevels('column.server') },
          { header: tLevels('column.personal') },
          { header: tLevels('column.total') },
          { header: tLevels('column.from') },
        ]}
        state={{ status: 'loading' }}
      />
    );
  if (shown.servers.length === 0)
    return (
      <NoServers
        title={t('noServers')}
        before={t('noServersBefore')}
        link={t('noServersLink')}
      />
    );
  return (
    <div className="flex flex-col gap-3">
      {shown.superAdmin && (
        <FormNote>{t('superAdmin', { name: userName })}</FormNote>
      )}
      <UserLevelTable
        caption={caption}
        servers={shown.servers}
        superAdmin={shown.superAdmin}
        draft={levels.draft}
      />
    </div>
  );
}

/**
 * The user's personal level on every server with the effective total and where it comes from; the tools open under
 * every server that has them, at any level.
 */
function UserLevelTable({
  caption,
  servers,
  superAdmin,
  draft,
}: {
  caption: string;
  servers: readonly UserServerLevel[];
  superAdmin: boolean;
  draft: UserDraft;
}) {
  const t = useTranslations('admin.levels');
  return (
    <ServerLevelTable
      caption={caption}
      servers={servers}
      draft={draft}
      table={USER_LEVEL_TABLE}
      // A quarter of the table: the name keeps room, "From" takes what the fixed columns leave.
      widths={{ server: 'w-1/4', total: 'w-24' }}
      level={{
        header: t('column.personal'),
        labelOf: (server) => t('accessName.personal', { server }),
        variant: 'personal',
        levels: USER_LEVELS,
      }}
      gives={(server, value) => userGives(server, superAdmin, value)}
      granted={(server, value) => userGives(server, superAdmin, value) !== null}
      from={(server, value) => (
        <AccessFrom server={server} superAdmin={superAdmin} value={value} />
      )}
      canExpand={(server) => server.tools !== null && server.tools.length > 0}
      picker={(server, value, slot) => (
        <ServerTools
          slot={slot}
          server={server}
          superAdmin={superAdmin}
          value={value}
          onMarksChange={(marks) => draft.setMarks(server.server, marks)}
        />
      )}
      onDiscard={draft.discard}
    />
  );
}

/** A level's name as MC-37 gives it, the same on every screen. */
function useLevelName(): (level: UserLevel) => string {
  const t = useTranslations('admin.levels');
  return (level) =>
    level === 'denied' ? t('personal.denied.label') : t(`role.${level}.label`);
}

/** The name of a source of access in "From" and in a tool's line. */
function useSourceName(
  server: UserServerLevel,
): (source: AccessSource) => string {
  const t = useTranslations('admin.levels.from');
  const locale = useLocale();
  return (source) => {
    if (source.kind === 'super_admin') return t('superAdmin');
    if (source.kind === 'personal') return t('personal');
    const role = server.roles.find((entry) => entry.id === source.roleId);
    return role === undefined ? '' : builtinRoleName(role.name, locale);
  };
}

/**
 * "From" (MC-40): "Super administrator"; otherwise "denied personally" first under a personal "Denied", then
 * every role with its level, "All users" among them, and "personally" while the personal level gives something.
 */
function AccessFrom({
  server,
  superAdmin,
  value,
}: {
  server: UserServerLevel;
  superAdmin: boolean;
  value: UserLevelValue;
}) {
  const t = useTranslations('admin.levels');
  const locale = useLocale();
  const levelName = useLevelName();
  const parts = superAdmin
    ? [t('from.superAdmin')]
    : [
        ...server.roles.map((role) =>
          t('from.role', {
            role: builtinRoleName(role.name, locale),
            level: levelName(role.level),
          }),
        ),
        ...(value.level === 'none' || value.level === 'denied'
          ? []
          : [t('from.personal')]),
      ];
  const denied = !superAdmin && value.level === 'denied';
  if (parts.length === 0 && !denied)
    return <span className="text-ui">{t('nothing')}</span>;
  // A line breaks between the sources only; a source longer than the column is cut with an ellipsis.
  return (
    <span
      className={cn(
        CAPTION,
        'flex min-w-0 flex-wrap items-center gap-x-1 text-muted-foreground',
      )}
    >
      {denied && <StateBadge state="closed">{t('coverage.denied')}</StateBadge>}
      {/* The space between the sources is a text node: the flex gap spaces them on screen, it keeps the text read. */}
      {parts.map((part, index) => (
        <Fragment key={part}>
          {index > 0 && ' '}
          <span className="max-w-full truncate" title={part}>
            {index < parts.length - 1 ? `${part} ·` : part}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

/** The expanded tools of one server: each with its effective access, the personal choice under "Selected". */
function ServerTools({
  slot,
  server,
  superAdmin,
  value,
  onMarksChange,
}: {
  slot: PickerSlot;
  server: UserServerLevel;
  superAdmin: boolean;
  value: UserLevelValue;
  onMarksChange: (marks: Marks) => void;
}) {
  const sourceName = useSourceName(server);
  const accessOf = (tool: LevelTool): ToolAccess => {
    const { state, sources } = coverageOf(server, superAdmin, value, tool);
    return {
      state,
      from: sources.length === 0 ? null : sources.map(sourceName).join(' · '),
    };
  };
  return (
    <PersonalToolPicker
      {...slot}
      tools={server.tools ?? []}
      accessOf={accessOf}
      marks={value.level === 'pick' ? value.marks : null}
      savedMarks={server.personal.level === 'pick' ? server.personal.marks : []}
      onMarksChange={onMarksChange}
    />
  );
}
