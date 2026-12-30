'use client';

import { UsersIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

import {
  adminPath,
  adminRecordPath,
  adminRecordTabPath,
  isApiRequestError,
  type AdminRecordTab,
} from '@overture-os/client';
import {
  IdentityErrorCode,
  type RoleDetail,
  type UpdateRoleBody,
} from '@overture-os/contracts';
import {
  ActionsMenu,
  builtinRoleName,
  CAPTION,
  DataTable,
  isNotFound,
  PageHeader,
  RecordPlaceholder,
  rereadOnNotFound,
  SavingSwitch,
  StateBadge,
  Tabs,
  TabsContent,
  ThreadNotice,
  useAdminTitles,
  type DataTableRow,
} from '@overture-os/ui';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { adminApi } from '@/features/admin/admin-api';
import { useResource } from '@/hooks/use-resource';
import { GrantsSection } from '../grants/grants-section';
import { RecordTabList } from '../record-tab-list';

import { RoleNameDialog } from './role-name-dialog';
import { RoleToolsTab, useRoleLevels } from './role-tools-tab';

const ADMIN_RIGHT_LOG_EVENT = 'admin: role admin right';

/** "Tools" lives at the role's own address; the others after it (access-levels C3 web, addresses). */
type RoleTab = 'tools' | AdminRecordTab<'roles'>;
const ROLE_TABS: readonly RoleTab[] = ['tools', 'models', 'rights', 'members'];

const tabHref = (id: string, tab: RoleTab): string =>
  tab === 'tools'
    ? adminRecordPath('roles', id)
    : adminRecordTabPath('roles', id, tab);

/** Error handling: like a role that is gone (404), a built-in one (409) is read again; the page shows what the server holds. */
const isBuiltinRefusal = (error: unknown): boolean =>
  isApiRequestError(error) && error.code === IdentityErrorCode.BUILTIN_ROLE;

/**
 * UXRD AD-06: a role's page — the header with its «⋯» menu and the tabs "Tools", "Models", "Permissions",
 * "Members". The levels draft lives here, not in its tab, so switching tabs keeps unsaved changes (KD-11).
 * "Super administrator" has no menu; "All users" has only "Create a copy" (AC-38.2).
 */
export function RolePage({ id, tab = 'tools' }: { id: string; tab?: RoleTab }) {
  const titles = useAdminTitles();
  const t = useTranslations('admin.roles');
  const locale = useLocale();
  const router = useRouter();
  const role = useResource(() => adminApi.roles.get(id), `role:${id}`);
  const levels = useRoleLevels(id);
  const [renaming, setRenaming] = useState(false);
  const [copying, setCopying] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [grantingAdmin, setGrantingAdmin] = useState(false);

  if (isNotFound(role.error))
    return <ThreadNotice variant="record-not-found" section="roles" />;
  const data = role.data;
  if (data === undefined)
    return (
      <RecordPlaceholder
        section="roles"
        resource={role}
        loadFailed={t('loadFailed')}
      />
    );

  const name = builtinRoleName(data.name, locale);

  /** Every change: the refusal of a gone or built-in role reads the role again and still reaches its control. */
  const change = rereadOnNotFound(role.reload, isBuiltinRefusal);

  const save = async (body: UpdateRoleBody): Promise<void> => {
    await change(() => adminApi.roles.update(id, body));
    role.reload();
  };

  const remove = async (): Promise<void> => {
    await change(() => adminApi.roles.remove(id));
    toast.success(t('removed'));
    router.push(adminPath('roles'));
  };

  const kind = data.builtinKind;
  const copyAction = { label: t('copy'), onSelect: () => setCopying(true) };
  const actions =
    kind === 'super_admin'
      ? []
      : kind === 'everyone'
        ? [copyAction]
        : [
            { label: t('rename'), onSelect: () => setRenaming(true) },
            copyAction,
            { label: t('remove'), onSelect: () => setDeleting(true) },
          ];

  return (
    <>
      <PageHeader
        area={titles.panel}
        parents={[titles.parent('roles')]}
        title={name}
        badge={
          kind !== null ? (
            <StateBadge variant="source">{t('builtin')}</StateBadge>
          ) : undefined
        }
      >
        {actions.length > 0 && <ActionsMenu name={name} actions={actions} />}
      </PageHeader>
      <Tabs value={tab} className="gap-4">
        <RecordTabList
          tabs={ROLE_TABS}
          label={(value) => t(`tabs.${value}`)}
          href={(value) => tabHref(id, value)}
          changedTab={levels.draft.changedCount > 0 ? 'tools' : null}
        />
        <TabsContent value={tab}>
          {tab === 'tools' && (
            <RoleToolsTab roleName={name} builtinKind={kind} levels={levels} />
          )}
          {tab === 'models' && <GrantsSection holder={{ kind: 'role', id }} />}
          {tab === 'rights' && (
            <RightsTab
              role={data}
              onSave={save}
              confirmAdmin={setGrantingAdmin}
            />
          )}
          {tab === 'members' &&
            (kind === 'everyone' ? (
              <p className="text-body text-muted-foreground">
                {t('everyoneMembers')}
              </p>
            ) : (
              <MembersTab members={data.members} />
            ))}
        </TabsContent>
      </Tabs>
      {kind !== 'super_admin' && (
        <RoleNameDialog
          open={copying}
          onOpenChange={setCopying}
          copyOf={{ id, name: data.name }}
        />
      )}
      {kind === null && (
        <>
          <RoleNameDialog
            open={renaming}
            onOpenChange={setRenaming}
            role={{ id, name: data.name }}
            onRenamed={role.reload}
          />
          <ConfirmDialog
            open={deleting}
            onOpenChange={setDeleting}
            title={t('removeTitle', { role: name })}
            body={t('removeBody')}
            confirmLabel={t('remove')}
            onConfirm={remove}
            logEvent="admin: role delete"
            focusTitleAfterConfirm
          />
          <ConfirmDialog
            open={grantingAdmin}
            onOpenChange={setGrantingAdmin}
            title={t('grantAdminTitle', { role: name })}
            body={t('grantAdminBody', { members: data.members.length })}
            confirmLabel={t('grantAdmin')}
            onConfirm={() => save({ isAdmin: true })}
            logEvent={ADMIN_RIGHT_LOG_EVENT}
          />
        </>
      )}
    </>
  );
}

/**
 * AD-06 "Permissions": the admin right, the training rights and the plugins right. "Super administrator" has them all, on and unavailable;
 * "All users" has none and never can (FR-38).
 */
function RightsTab({
  role,
  onSave,
  confirmAdmin,
}: {
  role: RoleDetail;
  onSave: (body: UpdateRoleBody) => Promise<void>;
  confirmAdmin: (open: boolean) => void;
}) {
  const t = useTranslations('admin.roles');
  const builtin = role.builtinKind !== null;
  const superAdmin = role.builtinKind === 'super_admin';
  return (
    <div className="flex flex-col gap-6 text-ui">
      <SavingSwitch
        label={t('adminRight')}
        checked={superAdmin || role.isAdmin}
        disabled={builtin}
        onSave={(isAdmin) => onSave({ isAdmin })}
        logEvent={ADMIN_RIGHT_LOG_EVENT}
        confirmOn={() => confirmAdmin(true)}
      />
      {/* RT-01: the training rights save at once. */}
      <SavingSwitch
        label={t('trainOwn.label')}
        hint={superAdmin ? t('alwaysOn') : t('trainOwn.hint')}
        checked={superAdmin || role.trainOwn}
        disabled={builtin}
        onSave={(trainOwn) => onSave({ trainOwn })}
        logEvent="admin: role train own"
      />
      <SavingSwitch
        label={t('trainAny.label')}
        hint={superAdmin ? t('alwaysOn') : t('trainAny.hint')}
        checked={superAdmin || role.trainAny}
        disabled={builtin}
        onSave={(trainAny) => onSave({ trainAny })}
        logEvent="admin: role train any"
      />
      {/* plugins AD-02: the plugins right after the training rights (MC-29), saved at once. */}
      <SavingSwitch
        label={t('managePlugins.label')}
        hint={superAdmin ? t('alwaysOn') : t('managePlugins.hint')}
        checked={superAdmin || role.managePlugins}
        disabled={builtin}
        onSave={(managePlugins) => onSave({ managePlugins })}
        logEvent="admin: role manage plugins"
      />
      {role.builtinKind === 'everyone' && (
        <p className={`${CAPTION} text-muted-foreground`}>
          {t('everyoneRights')}
        </p>
      )}
    </div>
  );
}

/** AD-06 "Members": read only, each name links to the user's page (KD-7). */
function MembersTab({ members }: { members: RoleDetail['members'] }) {
  const t = useTranslations('admin');
  const rows: DataTableRow[] = members.map((member) => ({
    key: member.id,
    name: member.name,
    href: adminRecordPath('users', member.id),
    cells: [
      <span key="name" className="block truncate" title={member.name}>
        {member.name}
      </span>,
    ],
  }));

  return (
    <DataTable
      caption={t('roles.tabs.members')}
      columns={[{ header: t('users.user') }]}
      state={{
        status: 'ready',
        rows,
        empty: { Icon: UsersIcon, title: t('roles.noMembers') },
      }}
    />
  );
}
