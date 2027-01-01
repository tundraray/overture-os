'use client';

import { LoaderCircleIcon, ShieldIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';

import {
  adminRecordTabPath,
  audienceApi,
  isApiRequestError,
  type AdminRecordTab,
} from '@overture-os/client';
import {
  IdentityErrorCode,
  type AdminUserDetail,
} from '@overture-os/contracts';
import {
  builtinRoleName,
  Button,
  CAPTION,
  cn,
  DataTable,
  describeRefusal,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  isNotFound,
  PageHeader,
  Tabs,
  TabsContent,
  ThreadNotice,
  useAdminTitles,
  type DataTableRow,
} from '@overture-os/ui';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { adminApi } from '@/features/admin/admin-api';
import { useResource } from '@/hooks/use-resource';
import type { Locale } from '@/i18n/pick-locale';
import { logger } from '@/lib/logger';
import { GrantsSection } from '../grants/grants-section';
import { RecordPage } from '../record-page';
import { RecordTabList } from '../record-tab-list';

import { ResetPasswordDialog } from './reset-password-dialog';
import { isLocalAccount, UserStatusBadge } from './user-list';
import { UserToolsTab, useUserLevels } from './user-tools-tab';

const PERSONAL_ADMIN_LOG_EVENT = 'admin: user personal admin';

/** "Tools" lives at the user's own address; the others after it (access-levels C3 web, addresses). */
type UserTab = 'tools' | AdminRecordTab<'users'>;
const USER_TABS: readonly UserTab[] = ['tools', 'models', 'rights', 'roles'];

type PageTranslator = ReturnType<typeof useTranslations<'admin.users.page'>>;

/** the personal right first, then the roles that give it, then "no". */
function adminRightText(
  { personal, roles }: AdminUserDetail['adminRight'],
  { t, locale }: { t: PageTranslator; locale: Locale },
): string {
  if (personal) return t('adminPersonal');
  if (roles.length > 0) {
    return t('adminByRole', {
      count: roles.length,
      roles: roles
        .map((role) => builtinRoleName(role.name, locale))
        .join(' · '),
    });
  }

  return t('adminNone');
}

/** Where a page action's refusal is shown: the header's status button, "Assign role", the admin right, a role row. */
type ActionPlace = 'status' | 'assign' | 'admin' | `role:${string}`;

type Failure = { place: ActionPlace; text: ReactNode };

type UserPageProps = { id: string; tab?: UserTab };

/**
 * one user — the header with blocking and, for a local account, "Reset password", and the tabs
 * "Tools", "Models", "Permissions", "Roles". The levels draft lives here, not in its tab, so switching tabs
 * keeps unsaved changes. Every change ends with a new read of the user (Invariant 4); a missing user is
 * "Record not found".
 */
export function UserPage({ id, tab = 'tools' }: UserPageProps) {
  const titles = useAdminTitles();
  const t = useTranslations('admin.users.page');
  const tAdmin = useTranslations('admin');
  const tErrors = useTranslations('errors');
  const locale = useLocale();
  const user = useResource(() => adminApi.users.get(id), `user:${id}`);
  const roles = useResource(audienceApi.roles, 'roles');
  const levels = useUserLevels(id);
  const [gone, setGone] = useState(false);
  const [pending, setPending] = useState<ActionPlace | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [blocking, setBlocking] = useState(false);
  const [granting, setGranting] = useState(false);
  const [resetting, setResetting] = useState(false);

  /**
   * Error handling of a refused page action, already logged by its caller. `USER_NOT_FOUND` turns the page
   * into "Record not found" at once; another 404 (a role removed meanwhile) has no text and the roles are
   * read again. True when the refusal still shows its text at the action.
   */
  const showsText = (error: unknown): boolean => {
    if (!isNotFound(error)) return true;
    if (
      isApiRequestError(error) &&
      error.code === IdentityErrorCode.USER_NOT_FOUND
    ) {
      setGone(true);
    } else {
      roles.reload();
    }

    return false;
  };

  /** An action on the page itself: its refusal is text at the action, its success a notice when it has `doneText`. */
  async function act(
    place: ActionPlace,
    logEvent: string,
    request: () => Promise<unknown>,
    doneText?: string,
  ): Promise<void> {
    setFailure(null);
    setPending(place);

    try {
      await request();
      logger.info(`${logEvent}: saved`, { userId: id });
      if (doneText !== undefined) toast.success(doneText);
    } catch (error) {
      const refusal = describeRefusal(tErrors, error, { logEvent, logger });
      if (showsText(error) && refusal !== null) {
        setFailure({ place, text: refusal.text });
      }
    } finally {
      setPending(null);
      user.reload();
    }
  }

  /**
   * An action inside a dialog: the dialog logs and shows its refusal, so the error goes on to it. On
   * `USER_NOT_FOUND` the page becomes "Record not found" in the same render, which takes the dialog away.
   */
  const track = async (request: () => Promise<unknown>): Promise<void> => {
    setFailure(null);

    try {
      await request();
    } catch (error) {
      showsText(error);
      throw error;
    } finally {
      user.reload();
    }
  };

  if (gone) return <ThreadNotice variant="record-not-found" section="users" />;

  // "All users" is every user's role: shown first, never offered, never removed.
  const everyone = roles.data?.find((role) => role.builtinKind === 'everyone');

  const errorAt = (place: ActionPlace): ReactNode =>
    failure?.place === place ? failure.text : undefined;

  const busy = pending !== null;

  const roleRow = (role: AdminUserDetail['roles'][number]): DataTableRow => {
    const place: ActionPlace = `role:${role.id}`;
    const name = builtinRoleName(role.name, locale);
    return {
      key: role.id,
      name,
      cells: [
        <span key="name" className="block truncate" title={name}>
          {name}
        </span>,
      ],
      actions: [
        {
          label: t('removeRole'),
          onSelect: () =>
            void act(place, 'admin: user role remove', () =>
              adminApi.users.removeRole(id, role.id),
            ),
          pending: pending === place,
          // One page action at a time: the other rows wait for the read that follows it.
          disabled: busy,
        },
      ],
      error: errorAt(place),
    };
  };

  const everyoneRow = (role: { id: string; name: string }): DataTableRow => {
    const name = builtinRoleName(role.name, locale);
    return {
      key: role.id,
      name,
      cells: [
        <span key="name" className="flex min-w-0 flex-col">
          <span className="truncate" title={name}>
            {name}
          </span>
          <span className={cn(CAPTION, 'text-muted-foreground')}>
            {t('everyone')}
          </span>
        </span>,
      ],
    };
  };

  return (
    <RecordPage section="users" record={user} loadFailed={t('loadFailed')}>
      {(detail) => {
        const active = detail.status === 'active';
        const personalAdmin = detail.adminRight.personal;

        const ownRoles = detail.roles.filter(
          (role) => role.id !== everyone?.id,
        );

        const held = new Set(detail.roles.map((role) => role.id));

        const assignable = (roles.data ?? []).filter(
          (role) => !held.has(role.id) && role.builtinKind !== 'everyone',
        );

        return (
          <>
            <PageHeader
              area={titles.panel}
              title={detail.name}
              parents={[titles.parent('users')]}
              badge={
                <>
                  {/* The email gives way before the name does: the title stays readable in a narrow header. */}
                  <span
                    className="min-w-0 shrink-[100] truncate text-caption text-muted-foreground"
                    title={detail.email}
                  >
                    {detail.email}
                  </span>
                  <UserStatusBadge status={detail.status} />
                </>
              }
            >
              {isLocalAccount(detail) && (
                <ActionButton
                  disabled={busy}
                  onClick={() => setResetting(true)}
                >
                  {t('resetPassword')}
                </ActionButton>
              )}
              {/* One button for both states, so focus returned to it after the confirmation stays on "Reactivate". */}
              <ActionButton
                disabled={busy}
                pending={pending === 'status'}
                onClick={
                  active
                    ? () => setBlocking(true)
                    : () =>
                        void act(
                          'status',
                          'admin: user unblock',
                          () => adminApi.users.unblock(id),
                          t('unblocked'),
                        )
                }
              >
                {active ? t('block') : t('unblock')}
              </ActionButton>
            </PageHeader>

            {errorAt('status') !== undefined && (
              <div className="mb-4">
                <ActionError>{errorAt('status')}</ActionError>
              </div>
            )}
            <Tabs value={tab} className="gap-4">
              <RecordTabList
                tabs={USER_TABS}
                label={(value) => tAdmin(`users.tabs.${value}`)}
                href={(value) => adminRecordTabPath('users', id, value)}
                changedTab={levels.draft.changedCount > 0 ? 'tools' : null}
              />
              <TabsContent value={tab}>
                {tab === 'tools' && (
                  <UserToolsTab userName={detail.name} levels={levels} />
                )}
                {tab === 'models' && (
                  <GrantsSection holder={{ kind: 'user', id }} />
                )}
                {tab === 'roles' && (
                  <div className="flex flex-col gap-3">
                    <DataTable
                      caption={tAdmin('users.roles')}
                      columns={[{ header: tAdmin('roles.role') }]}
                      state={{
                        status: 'ready',
                        rows: [
                          ...(everyone === undefined
                            ? []
                            : [everyoneRow(everyone)]),
                          ...ownRoles.map(roleRow),
                        ],
                        empty: { Icon: ShieldIcon, title: t('noOtherRoles') },
                      }}
                    />
                    {everyone !== undefined && ownRoles.length === 0 && (
                      <p className={cn(CAPTION, 'text-muted-foreground')}>
                        {t('noOtherRoles')}
                      </p>
                    )}
                    <div className="flex flex-col items-start gap-1.5">
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          disabled={
                            busy ||
                            roles.status !== 'ready' ||
                            assignable.length === 0
                          }
                          render={<Button variant="outline" size="sm" />}
                        >
                          {pending === 'assign' && <Spinner />}
                          {t('assignRole')}
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="start"
                          className="w-auto min-w-40"
                        >
                          {assignable.map((role) => (
                            <DropdownMenuItem
                              key={role.id}
                              onClick={() =>
                                void act(
                                  'assign',
                                  'admin: user role assign',
                                  () => adminApi.users.assignRole(id, role.id),
                                )
                              }
                            >
                              {builtinRoleName(role.name, locale)}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                      {errorAt('assign') !== undefined && (
                        <ActionError>{errorAt('assign')}</ActionError>
                      )}
                    </div>
                  </div>
                )}
                {tab === 'rights' && (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-3">
                      <h2 className="text-heading font-semibold">
                        {tAdmin('roles.adminRight')}
                      </h2>
                      <span className="text-ui">
                        {adminRightText(detail.adminRight, { t, locale })}
                      </span>
                      <ActionButton
                        disabled={busy}
                        pending={pending === 'admin'}
                        onClick={
                          personalAdmin
                            ? () =>
                                void act(
                                  'admin',
                                  PERSONAL_ADMIN_LOG_EVENT,
                                  () =>
                                    adminApi.users.setPersonalAdmin(id, false),
                                )
                            : () => setGranting(true)
                        }
                      >
                        {personalAdmin
                          ? t('revokePersonal')
                          : t('grantPersonal')}
                      </ActionButton>
                    </div>
                    {errorAt('admin') !== undefined && (
                      <ActionError>{errorAt('admin')}</ActionError>
                    )}
                  </div>
                )}
              </TabsContent>
            </Tabs>

            <ConfirmDialog
              open={blocking}
              onOpenChange={setBlocking}
              title={t('blockTitle', { name: detail.name })}
              body={t('blockBody')}
              confirmLabel={t('block')}
              onConfirm={async () => {
                await track(() => adminApi.users.block(id));
                toast.success(t('blocked'));
              }}
              logEvent="admin: user block"
            />
            <ConfirmDialog
              open={granting}
              onOpenChange={setGranting}
              title={t('grantTitle', { name: detail.name })}
              body={t('grantBody')}
              confirmLabel={t('grantConfirm')}
              onConfirm={() =>
                track(() => adminApi.users.setPersonalAdmin(id, true))
              }
              logEvent={PERSONAL_ADMIN_LOG_EVENT}
            />
            {isLocalAccount(detail) && (
              <ResetPasswordDialog
                open={resetting}
                onOpenChange={setResetting}
                user={{ id, name: detail.name }}
                track={track}
              />
            )}
          </>
        );
      }}
    </RecordPage>
  );
}

function Spinner() {
  return <LoaderCircleIcon aria-hidden className="animate-spin" />;
}

type ActionButtonProps = {
  disabled: boolean;
  pending?: boolean;
  onClick: () => void;
  children: string;
};

function ActionButton({
  disabled,
  pending = false,
  onClick,
  children,
}: ActionButtonProps) {
  return (
    <Button variant="outline" size="sm" disabled={disabled} onClick={onClick}>
      {pending && <Spinner />}
      {children}
    </Button>
  );
}

/** A refused action's text at the action (Caption, `--destructive`), announced. */
function ActionError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className={cn(CAPTION, 'font-medium text-destructive')}>
      {children}
    </p>
  );
}
