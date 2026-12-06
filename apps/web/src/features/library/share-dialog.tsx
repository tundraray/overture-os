'use client';

import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { Combobox } from '@base-ui/react/combobox';
import { useLocale, useTranslations } from 'next-intl';
import { CheckIcon, Info, LoaderCircle, User, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import type {
  RecordAudience,
  RecordDetail,
  RecordSummary,
  RoleList,
} from '@overture-os/contracts';
import { CAPTION, FormError } from '@/components/admin-form';
import { useShellServices } from '@/lib/shell/shell-services';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  EMPLOYEE_SEARCH_DELAY_MS,
  useDebouncedValue,
} from '@/hooks/use-debounced-value';
import { useResource } from '@/hooks/use-resource';
import { audienceApi } from './audience-api';
import { builtinName, builtinRoleName } from '@/i18n/builtin-name';
import type { LibraryTranslator } from '@/i18n/catalog';
import type { Locale } from '@/i18n/pick-locale';
import { libraryApi } from '@/features/library/library-api';
import { describeLibraryError } from '@/features/library/library-errors';
import { recordAction } from '@/features/library/record-action';
import { cn } from 'cn';

/** What the dialog reads of a record: a plugin, or one's own agent, skill or deep agent. */
export type ShareRecord = Pick<
  RecordSummary,
  'id' | 'kind' | 'name' | 'builtinKey' | 'plugin' | 'audience'
>;

/**
 * plugins KD-6, deep-agents KD-9: `admin` — an administrator chooses roles (with "All employees") and employees;
 * `employee` — the lead or owner without that right chooses only employees, and the administrator's choice goes back
 * as it was read.
 */
type ShareVariant = 'employee' | 'admin';

type ShareDialogProps = {
  record: ShareRecord;
  variant: ShareVariant;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The audience is saved and the dialog has closed. */
  onSaved: (saved: RecordDetail) => void;
};

/**
 * SH-01 (share-dialog.md; plugins UXRD Screen 8, deep-agents UXRD DA-13): who sees a plugin or one's own record — a
 * plugin's texts are MC-27, an own record's MC-28. The body mounts with the open dialog, so the roles are read on
 * every open (read-on-open). A save goes through `recordAction`, names the new circle in a toast and re-reads
 * `libraryIndex`; a refusal stays in the form with the choice as it was.
 */
function ShareDialog({
  record,
  variant,
  open,
  onOpenChange,
  onSaved,
}: ShareDialogProps) {
  const t = useTranslations('library');
  const locale = useLocale();
  const done = (saved: RecordDetail): void => {
    onOpenChange(false);
    onSaved(saved);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>
            {t('share.title', { name: builtinName(record, locale) })}
          </DialogTitle>
        </DialogHeader>
        {variant === 'admin' ? (
          <AdminAudience record={record} onDone={done} />
        ) : (
          <EmployeeAudience record={record} onDone={done} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Who can see it: …" (plugins MC-21, deep-agents MC-28) on a plugin's page and on one's own record (DA-13): it opens
 * SH-01 — an administrator in the administrator's variant, the lead or owner without that right in the employee's.
 * `onSaved` gets the record as the save returned it.
 */
export function AudienceButton({
  record,
  onSaved,
}: {
  record: ShareRecord;
  onSaved: (saved: RecordDetail) => void;
}) {
  const t = useTranslations('library');
  const locale = useLocale();
  const { currentUser } = useShellServices();
  const isAdmin = useStore(
    currentUser,
    (state) => state.user?.isAdmin === true,
  );
  const [open, setOpen] = useState(false);
  const holders = audienceText(t, record.audience, locale);
  const text =
    holders === null
      ? t('share.buttonOnlyYou')
      : t('share.button', { holders });
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        title={text}
        className="min-w-0 max-w-full md:max-w-80"
        onClick={() => setOpen(true)}
      >
        <span className="truncate">{text}</span>
      </Button>
      <ShareDialog
        record={record}
        variant={isAdmin ? 'admin' : 'employee'}
        open={open}
        onOpenChange={setOpen}
        onSaved={onSaved}
      />
    </>
  );
}

/** "All employees" stands among the holders as a row of its own: it is `everyone: true`, never a role id. */
type HolderKind = 'everyone' | 'role' | 'user';

/** A holder of the record; `email` only for an employee from the search. */
type Holder = { kind: HolderKind; id: string; name: string; email?: string };

const EVERYONE_ID = 'everyone';

const holderKey = (holder: Holder): string => `${holder.kind}:${holder.id}`;

const byName =
  (locale: Locale) =>
  (a: { name: string }, b: { name: string }): number =>
    a.name.localeCompare(b.name, locale);

/** The holders as saved, in the order of share-dialog.md: "all" and roles, then employees, each by name. */
function holdersOf(
  t: LibraryTranslator,
  audience: RecordAudience,
  locale: Locale,
): Holder[] {
  const everyone: Holder[] =
    audience.everyone === true
      ? [{ kind: 'everyone', id: EVERYONE_ID, name: t('share.everyone') }]
      : [];
  const roles = audience.roles
    .map((role): Holder => ({
      kind: 'role',
      id: role.id,
      name: builtinRoleName(role.name, locale),
    }))
    .sort(byName(locale));
  const users = (audience.users ?? [])
    .map((user): Holder => ({ kind: 'user', id: user.id, name: user.name }))
    .sort(byName(locale));
  return [...everyone, ...roles, ...users];
}

/** Holders shown by name before "and {N} more" (MC-21). */
const HOLDERS_NAMED = 3;

/**
 * MC-21 "Who can see it: {holders}", and the panel's column "Who sees it": up to three holders by name, then "and {N} more";
 * `null` — the record is shared with no one.
 */
export function audienceText(
  t: LibraryTranslator,
  audience: RecordAudience,
  locale: Locale,
): string | null {
  const names = holdersOf(t, audience, locale).map((holder) => holder.name);
  if (names.length === 0) return null;
  return t('share.holders', {
    names: names.slice(0, HOLDERS_NAMED).join(', '),
    rest: Math.max(names.length - HOLDERS_NAMED, 0),
  });
}

type AudienceProps = {
  record: ShareRecord;
  onDone: (saved: RecordDetail) => void;
};

/** An own record's texts are MC-28's; a plugin's MC-27's. */
const ownRecord = (record: ShareRecord): boolean => record.kind !== 'plugin';

/** The save of both variants: one `recordAction` `audience`, then the toast, `libraryIndex` and `onDone`. */
function useAudienceSave({ record, onDone }: AudienceProps) {
  const { libraryIndex } = useShellServices();
  const t = useTranslations('library');
  const tErrors = useTranslations('errors');
  const locale = useLocale();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ReactNode>(null);

  async function save(chosen: readonly Holder[]): Promise<void> {
    const idsOf = (kind: HolderKind): string[] =>
      chosen
        .filter((holder) => holder.kind === kind)
        .map((holder) => holder.id);
    setSaving(true);
    setError(null);
    try {
      // The audience body carries no version.
      const saved: RecordDetail = await recordAction(
        {
          recordId: record.id,
          kind: record.kind,
          action: 'audience',
          version: null,
        },
        () =>
          libraryApi.saveAudience(record.id, {
            everyone: chosen.some((holder) => holder.kind === 'everyone'),
            roleIds: idsOf('role'),
            userIds: idsOf('user'),
          }),
      );
      const holders = audienceText(t, saved.audience, locale);
      const nobody = ownRecord(record)
        ? t('share.nowOnlyYou')
        : t('share.empty');
      toast.success(holders === null ? nobody : t('share.nowSee', { holders }));
      void libraryIndex.refresh();
      onDone(saved);
    } catch (cause) {
      // `recordAction` has logged the refusal; the choice stays as it was.
      setError(
        describeLibraryError(tErrors, cause, {
          where: 'share',
          kind: record.kind,
        }).text,
      );
      setSaving(false);
    }
  }

  return { saving, error, save };
}

const sameHolders = (a: readonly Holder[], b: readonly Holder[]): boolean => {
  const keys = new Set(a.map(holderKey));
  return (
    a.length === b.length && b.every((holder) => keys.has(holderKey(holder)))
  );
};

/** The administrator's variant: roles, "All employees" and employees, each row with «✕». */
function AdminAudience({ record, onDone }: AudienceProps) {
  const t = useTranslations('library');
  const locale = useLocale();
  const roles = useResource(audienceApi.roles, record.id, 'library');
  const saved = useMemo(
    () => holdersOf(t, record.audience, locale),
    [t, record.audience, locale],
  );
  const [chosen, setChosen] = useState<Holder[]>(saved);
  const { saving, error, save } = useAudienceSave({ record, onDone });
  const changed = !sameHolders(chosen, saved);

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (saving || !changed) return;
    void save(chosen);
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <fieldset disabled={saving} className="flex min-w-0 flex-col gap-2">
        <legend className="text-foreground mb-2 text-sm leading-5 font-medium">
          {t('share.who')}
        </legend>
        {roles.status === 'loading' && <RowSkeletons />}
        {roles.status === 'error' && <LoadFailed onRetry={roles.reload} />}
        {roles.data !== undefined && (
          <>
            <HolderSearch
              roles={roles.data}
              chosen={chosen}
              onChange={setChosen}
            />
            <HolderRows
              own={ownRecord(record)}
              chosen={chosen}
              locked={() => false}
              onRemove={(holder) =>
                setChosen((current) =>
                  current.filter(
                    (item) => holderKey(item) !== holderKey(holder),
                  ),
                )
              }
            />
          </>
        )}
        <Consequence own={ownRecord(record)} />
      </fieldset>
      {error !== null && <FormError>{error}</FormError>}
      <ShareActions
        saving={saving}
        disabled={!changed || roles.status !== 'ready'}
      />
    </form>
  );
}

/**
 * The lead's and the owner's variant without the administrator's right (plugins KD-6, deep-agents KD-9): the search
 * finds only employees; "all" and the roles the administrator chose stand as rows "chosen by an administrator"
 * without «✕», and the body sends them as they were read.
 */
function EmployeeAudience({ record, onDone }: AudienceProps) {
  const t = useTranslations('library');
  const locale = useLocale();
  const saved = useMemo(
    () => holdersOf(t, record.audience, locale),
    [t, record.audience, locale],
  );
  const [chosen, setChosen] = useState<Holder[]>(saved);
  const { saving, error, save } = useAudienceSave({ record, onDone });
  const changed = !sameHolders(chosen, saved);
  const locked = (holder: Holder): boolean => holder.kind !== 'user';

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (saving || !changed) return;
    void save(chosen);
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <fieldset disabled={saving} className="flex min-w-0 flex-col gap-2">
        <legend className="text-foreground mb-2 text-sm leading-5 font-medium">
          {t('share.who')}
        </legend>
        <HolderSearch
          roles={null}
          chosen={chosen}
          onChange={(next) =>
            // The administrator's rows stay whatever the combobox hands back.
            setChosen([
              ...chosen.filter(locked),
              ...next.filter((holder) => !locked(holder)),
            ])
          }
        />
        <HolderRows
          own={ownRecord(record)}
          chosen={chosen}
          locked={locked}
          onRemove={(holder) =>
            setChosen((current) =>
              current.filter((item) => holderKey(item) !== holderKey(holder)),
            )
          }
        />
        <Consequence own={ownRecord(record)} />
      </fieldset>
      {error !== null && <FormError>{error}</FormError>}
      <ShareActions saving={saving} disabled={!changed} />
    </form>
  );
}

/**
 * The search: the administrator's finds roles (with "All employees") by the text here and employees by the panel's
 * search; the lead's (`roles` `null`) finds only employees (MC-27).
 */
function HolderSearch({
  roles,
  chosen,
  onChange,
}: {
  roles: RoleList | null;
  chosen: Holder[];
  onChange: (chosen: Holder[]) => void;
}) {
  const t = useTranslations('library');
  const locale = useLocale();
  const [query, setQuery] = useState('');
  const searched = useDebouncedValue(query.trim(), EMPLOYEE_SEARCH_DELAY_MS);
  const users = useResource(
    () => audienceApi.shareUsers({ query: searched, cursor: null }),
    searched,
    'library',
  );
  const lead = roles === null;

  const candidates = useMemo((): Holder[] => {
    const needle = query.trim().toLocaleLowerCase(locale);
    const matchingRoles = (roles ?? [])
      .map((role): Holder =>
        role.builtinKind === 'everyone'
          ? { kind: 'everyone', id: EVERYONE_ID, name: t('share.everyone') }
          : {
              kind: 'role',
              id: role.id,
              name: builtinRoleName(role.name, locale),
            },
      )
      .filter((role) => role.name.toLocaleLowerCase(locale).includes(needle))
      .sort(byName(locale));
    const found = (users.data?.users ?? []).map((user): Holder => ({
      kind: 'user',
      id: user.id,
      name: user.name,
      email: user.email,
    }));
    return [...matchingRoles, ...found];
  }, [roles, users.data, query, locale, t]);

  return (
    <Combobox.Root
      multiple
      items={candidates}
      // The list is already narrowed: roles here, employees by the server.
      filter={null}
      value={chosen}
      onValueChange={onChange}
      isItemEqualToValue={(item: Holder, value: Holder) =>
        holderKey(item) === holderKey(value)
      }
      itemToStringLabel={(holder: Holder) => holder.name}
      inputValue={query}
      onInputValueChange={setQuery}
    >
      <Combobox.Input
        render={<Input className="text-sm" />}
        aria-label={t(lead ? 'share.searchUser' : 'share.search')}
        placeholder={t(
          lead ? 'share.searchUserPlaceholder' : 'share.searchPlaceholder',
        )}
      />
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} className="isolate z-50">
          <Combobox.Popup className="max-h-[min(var(--available-height),16rem)] w-(--anchor-width) overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10">
            <Combobox.Empty
              className={cn(
                CAPTION,
                'px-2 py-1.5 text-muted-foreground empty:hidden',
              )}
            >
              {users.status === 'error'
                ? t('share.usersFailed')
                : t('share.noMatches')}
            </Combobox.Empty>
            <Combobox.List>
              {(holder: Holder) => (
                <Combobox.Item
                  key={holderKey(holder)}
                  value={holder}
                  // The kind is part of the option's name (share-dialog.md, Accessibility).
                  aria-label={t('share.option', {
                    name: holder.name,
                    holder: holder.kind,
                  })}
                  className="flex cursor-default items-center gap-2 rounded-md px-2 py-1 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground touch:min-h-10"
                >
                  <HolderIcon kind={holder.kind} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{holder.name}</span>
                    {holder.email !== undefined && (
                      <span
                        className={cn(
                          CAPTION,
                          'truncate text-muted-foreground',
                        )}
                      >
                        {holder.email}
                      </span>
                    )}
                  </span>
                  <Combobox.ItemIndicator>
                    <CheckIcon className="size-4" aria-hidden />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}

function HolderIcon({ kind }: { kind: HolderKind }) {
  const Icon = kind === 'user' ? User : Users;
  return <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />;
}

/**
 * Part 4 of share-dialog.md: a row per holder, scrolling inside the dialog; a `locked` row — the administrator's
 * choice in the employee's variant — says so and has no «✕». Empty — a plugin: only the viewer and the
 * administrators see it; an own record: only the viewer.
 */
function HolderRows({
  own,
  chosen,
  locked,
  onRemove,
}: {
  own: boolean;
  chosen: Holder[];
  locked: (holder: Holder) => boolean;
  onRemove: (holder: Holder) => void;
}) {
  const t = useTranslations('library');
  if (chosen.length === 0) {
    return (
      <p className={cn(CAPTION, 'text-muted-foreground')}>
        {t(own ? 'share.emptyOwn' : 'share.empty')}
      </p>
    );
  }
  return (
    <ul
      aria-label={t('share.who')}
      className="flex max-h-60 flex-col overflow-y-auto"
    >
      {chosen.map((holder) => (
        <li
          key={holderKey(holder)}
          className="border-border flex min-h-9 items-center gap-2 border-b py-1 text-sm text-foreground last:border-b-0 touch:min-h-10"
        >
          <HolderIcon kind={holder.kind} />
          <span className="min-w-0 flex-1 truncate">{holder.name}</span>
          {locked(holder) ? (
            <span className={cn(CAPTION, 'shrink-0 text-muted-foreground')}>
              {t('share.byAdmin')}
            </span>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="shrink-0"
              aria-label={t('share.remove', {
                name: holder.name,
                holder: holder.kind,
              })}
              onClick={() => onRemove(holder)}
            >
              <X aria-hidden />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Part 5: a plugin's recipients turn it on themselves; an own record's run it, and only its owner edits it. */
function Consequence({ own }: { own: boolean }) {
  const t = useTranslations('library');
  return (
    <p
      className={cn(CAPTION, 'flex items-start gap-1.5 text-muted-foreground')}
    >
      <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      {t(own ? 'share.consequenceOwn' : 'share.consequence')}
    </p>
  );
}

function RowSkeletons() {
  return (
    <div className="flex flex-col gap-2" aria-hidden>
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-5 w-32" />
      <Skeleton className="h-5 w-36" />
    </div>
  );
}

/** The load error: the text and "Retry" in place of the holders. */
function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('library');
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      {t('share.rolesFailed')}
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        {t('retry')}
      </Button>
    </div>
  );
}

function ShareActions({
  saving,
  disabled,
}: {
  saving: boolean;
  disabled: boolean;
}) {
  const t = useTranslations('library');
  return (
    <DialogFooter>
      <DialogClose
        render={<Button type="button" variant="outline" size="sm" />}
        disabled={saving}
      >
        {t('cancel')}
      </DialogClose>
      <Button type="submit" size="sm" disabled={saving || disabled}>
        {saving && <LoaderCircle className="animate-spin" aria-hidden />}
        {t('share.save')}
      </Button>
    </DialogFooter>
  );
}
