'use client';

import { libraryApi, audienceApi } from '@overture-os/client';
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useStore } from 'zustand';

import { useLocale, useTranslations } from 'use-intl';
import { LoaderCircle, User, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  ItemLevelSchema,
  LanguageSchema,
  type ItemLevel,
  type Language as Locale,
  type RecordAudience,
  type RecordDetail,
  type RecordKind,
  type RecordSummary,
  type RoleList,
} from '@overture-os/contracts';
import { builtinName, builtinRoleName } from '../../builtin-name';
import { Button } from '../../button';
import {
  Combobox,
  ComboboxDropdown,
  ComboboxInput,
  ComboboxOption,
} from '../../combobox';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FULL_SCREEN_DIALOG,
} from '../../dialog';
import { CAPTION } from '../../documents/form-parts';
import { FormError, FormNote } from '../../form-feedback';
import { Input } from '../../input';
import { useShellServices } from '../../lib/shell/shell-services';
import { useReadErrors } from '../../read-errors';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../select';
import { Skeleton } from '../../skeleton';
import type { LibraryTranslator } from '../../translators';
import {
  USER_SEARCH_DELAY_MS,
  useDebouncedValue,
} from '../../use-debounced-value';
import { useResource, type Resource } from '../../use-resource';
import { cn } from '../../utils';
import { describeLibraryError } from './library-errors';
import { useRecordAction } from './record-action';

/** What the dialog reads of a record: a plugin, or one's own agent, skill or deep agent. */
export type ShareRecord = Pick<
  RecordSummary,
  'id' | 'kind' | 'name' | 'builtinKey' | 'plugin' | 'audience'
>;

/**
 * plugins KD-6, deep-agents KD-9: `admin` — an administrator chooses roles (with "All users") and users;
 * `user` — the lead or owner without that right chooses only users, and the administrator's choice goes back
 * as it was read.
 */
type ShareVariant = 'user' | 'admin';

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
  const locale = LanguageSchema.parse(useLocale());
  const done = (saved: RecordDetail): void => {
    onOpenChange(false);
    onSaved(saved);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="wide" className={FULL_SCREEN_DIALOG}>
        <DialogHeader>
          <DialogTitle>
            {t('share.title', { name: builtinName(record, locale) })}
          </DialogTitle>
        </DialogHeader>
        <RecordAudienceForm
          record={record}
          admin={variant === 'admin'}
          onDone={done}
        />
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Who can see it: …" (plugins MC-21, deep-agents MC-28) on a plugin's page and on one's own record (DA-13): it opens
 * SH-01 — an administrator in the administrator's variant, the lead or owner without that right in the user's.
 * `onSaved` gets the record as the save returned it.
 */
export function AudienceButton({
  record,
  onSaved,
}: {
  record: ShareRecord;
  onSaved: (saved: RecordDetail) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <AudienceTrigger
        audience={record.audience}
        onClick={() => setOpen(true)}
      />
      <ShareRecordDialog
        record={record}
        open={open}
        onOpenChange={setOpen}
        onSaved={onSaved}
      />
    </>
  );
}

/** The button "Who can see it: …" that opens the share dialog, narrowing so the actions beside it keep their place. */
export function AudienceTrigger({
  audience,
  onClick,
}: {
  audience: RecordAudience;
  onClick: () => void;
}) {
  const t = useTranslations('library');
  const locale = LanguageSchema.parse(useLocale());
  const text = audienceButtonText(t, audience, locale);
  return (
    <Button
      variant="outline"
      size="sm"
      title={text}
      className="min-w-0 max-w-full shrink md:max-w-80"
      onClick={onClick}
    >
      <span className="truncate">{text}</span>
    </Button>
  );
}

/** "Who can see it: {holders}", or "Who can see it: only you" when the record is shared with no one. */
export function audienceButtonText(
  t: LibraryTranslator,
  audience: RecordAudience,
  locale: Locale,
): string {
  const holders = audienceText(t, audience, locale);
  return holders === null
    ? t('share.buttonOnlyYou')
    : t('share.button', { holders });
}

/**
 * The share dialog opened by an action of its own (a row's "Share", a page's menu): an administrator gets the administrator's
 * variant, the owner without that right the user's.
 */
export function ShareRecordDialog({
  record,
  open,
  onOpenChange,
  onSaved,
}: Omit<ShareDialogProps, 'variant'>) {
  const { currentUser } = useShellServices();
  const isAdmin = useStore(
    currentUser,
    (state) => state.user?.isAdmin === true,
  );
  return (
    <ShareDialog
      record={record}
      variant={isAdmin ? 'admin' : 'user'}
      open={open}
      onOpenChange={onOpenChange}
      onSaved={onSaved}
    />
  );
}

/** "All users" stands among the holders as a row of its own: it is `everyone: true`, never a role id. */
type HolderKind = 'everyone' | 'role' | 'user';

/** A holder; `email` only for a user from the search, `level` only where the holders have levels. */
export type Holder = {
  kind: HolderKind;
  id: string;
  name: string;
  email?: string;
  level?: ItemLevel;
};

const EVERYONE_ID = 'everyone';

const holderKey = (holder: Holder): string => `${holder.kind}:${holder.id}`;

const byName =
  (locale: Locale) =>
  (a: { name: string }, b: { name: string }): number =>
    a.name.localeCompare(b.name, locale);

type SavedHolder = { id: string; name: string; level?: ItemLevel };

/** The holders in the order they are shown: "all" and roles, then users, each by name. */
export function orderedHolders(
  t: LibraryTranslator,
  locale: Locale,
  saved: {
    /** `null` — not open to everyone. */
    everyone: { level?: ItemLevel } | null;
    roles: readonly SavedHolder[];
    users: readonly SavedHolder[];
  },
): Holder[] {
  const everyone: Holder[] =
    saved.everyone === null
      ? []
      : [
          {
            kind: 'everyone',
            id: EVERYONE_ID,
            name: t('share.everyone'),
            level: saved.everyone.level,
          },
        ];
  const roles = saved.roles
    .map(({ id, name, level }): Holder => ({
      kind: 'role',
      id,
      name: builtinRoleName(name, locale),
      level,
    }))
    .sort(byName(locale));
  const users = saved.users
    .map(({ id, name, level }): Holder => ({ kind: 'user', id, name, level }))
    .sort(byName(locale));
  return [...everyone, ...roles, ...users];
}

const recordHolders = (
  t: LibraryTranslator,
  audience: RecordAudience,
  locale: Locale,
): Holder[] =>
  orderedHolders(t, locale, {
    everyone: audience.everyone === true ? {} : null,
    roles: audience.roles,
    users: audience.users ?? [],
  });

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
  return holdersText(t, recordHolders(t, audience, locale));
}

/** Up to three holders by name, then "and {N} more"; `null` — no holders. */
export function holdersText(
  t: LibraryTranslator,
  holders: readonly Holder[],
): string | null {
  const names = holders.map((holder) => holder.name);
  if (names.length === 0) return null;
  return t('share.holders', {
    names: names.slice(0, HOLDERS_NAMED).join(', '),
    rest: Math.max(names.length - HOLDERS_NAMED, 0),
  });
}

/** An own record's texts are MC-28's; a plugin's MC-27's. */
const ownRecord = (record: ShareRecord): boolean => record.kind !== 'plugin';

/** Who can see a record: one `recordAction` `audience`, then the toast, `libraryIndex` and `onDone`. */
function RecordAudienceForm({
  record,
  admin,
  onDone,
}: {
  record: ShareRecord;
  admin: boolean;
  onDone: (saved: RecordDetail) => void;
}) {
  const recordAction = useRecordAction();
  const { libraryIndex } = useShellServices();
  const t = useTranslations('library');
  const tErrors = useTranslations('errors');
  const locale = LanguageSchema.parse(useLocale());
  const own = ownRecord(record);
  const saved = useMemo(
    () => recordHolders(t, record.audience, locale),
    [t, record.audience, locale],
  );

  async function save(chosen: readonly Holder[]): Promise<void> {
    const idsOf = (kind: HolderKind): string[] =>
      chosen
        .filter((holder) => holder.kind === kind)
        .map((holder) => holder.id);
    // The audience body carries no version.
    const answer: RecordDetail = await recordAction(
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
    const holders = audienceText(t, answer.audience, locale);
    const nobody = t(own ? 'share.nowOnlyYou' : 'share.empty');
    toast.success(holders === null ? nobody : t('share.nowSee', { holders }));
    void libraryIndex.refresh();
    onDone(answer);
  }

  return (
    <AudienceForm
      admin={admin}
      saved={saved}
      emptyText={t(own ? 'share.emptyOwn' : 'share.empty')}
      note={<Consequence kind={record.kind} />}
      onSave={save}
      // `recordAction` has logged the refusal.
      refusalText={(cause) =>
        describeLibraryError(tErrors, cause, {
          where: 'share',
          kind: record.kind,
        }).text
      }
    />
  );
}

const sameHolders = (a: readonly Holder[], b: readonly Holder[]): boolean => {
  const levels = new Map(a.map((holder) => [holderKey(holder), holder.level]));
  return (
    a.length === b.length &&
    b.every(
      (holder) =>
        levels.has(holderKey(holder)) &&
        levels.get(holderKey(holder)) === holder.level,
    )
  );
};

type AudienceFormProps = {
  saved: readonly Holder[];
  /** Each holder has a level, chosen in its row; a new one starts with the lowest. */
  withLevels?: boolean;
  emptyText: string;
  /** What the holders get, under them. */
  note: ReactNode;
  /** Sends the chosen holders; a refusal rejects and stays in the form with the choice as it was. */
  onSave: (chosen: readonly Holder[]) => Promise<void>;
  refusalText: (cause: unknown) => ReactNode;
};

/**
 * Who can see something. An administrator finds roles, with "All users" among them, and users; anyone else only users:
 * the roles the administrator chose stand as rows "chosen by an administrator" and go back as they were read.
 */
export function AudienceForm({
  admin,
  ...props
}: AudienceFormProps & { admin: boolean }) {
  // A right taken away while the form is open refuses the save: the form stays with the choice and the reason.
  const [openedByAdmin] = useState(admin);
  return openedByAdmin ? (
    <AdminHoldersForm {...props} />
  ) : (
    <HoldersForm {...props} roles={null} />
  );
}

function AdminHoldersForm(props: AudienceFormProps) {
  const roles = useResource(
    audienceApi.roles,
    'roles',
    'library',
    useReadErrors(),
  );
  return <HoldersForm {...props} roles={roles} />;
}

function HoldersForm({
  roles,
  saved,
  withLevels = false,
  emptyText,
  note,
  onSave,
  refusalText,
}: AudienceFormProps & {
  /** The roles an administrator chooses from; `null` — not an administrator. */
  roles: Resource<RoleList> | null;
}) {
  const t = useTranslations('library');
  const [chosen, setChosen] = useState<readonly Holder[]>(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  const changed = !sameHolders(chosen, saved);
  const ready = roles === null || roles.data !== undefined;
  const locked = (holder: Holder): boolean =>
    roles === null && holder.kind !== 'user';

  const change = (next: readonly Holder[]): void =>
    setChosen(
      withLevels
        ? next.map((holder) => ({ ...holder, level: holder.level ?? 'view' }))
        : next,
    );
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (saving || !changed) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(chosen);
    } catch (cause) {
      setError(refusalText(cause));
      setSaving(false);
    }
  };

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
    >
      <fieldset disabled={saving} className="flex min-w-0 flex-col gap-2">
        <legend className="text-foreground mb-2 text-ui font-medium">
          {t('share.who')}
        </legend>
        {roles?.status === 'loading' && <RowSkeletons />}
        {roles?.status === 'error' && (
          <LoadFailed text={t('share.rolesFailed')} onRetry={roles.reload} />
        )}
        {ready && (
          <>
            <HolderSearch
              roles={roles?.data ?? null}
              chosen={chosen}
              onChange={(next) =>
                // The administrator's rows stay whatever the combobox hands back.
                change([
                  ...chosen.filter(locked),
                  ...next.filter((holder) => !locked(holder)),
                ])
              }
            />
            <HolderRows
              emptyText={emptyText}
              chosen={chosen}
              locked={locked}
              onLevel={(holder, level) =>
                setChosen((current) =>
                  current.map((item) =>
                    holderKey(item) === holderKey(holder)
                      ? { ...item, level }
                      : item,
                  ),
                )
              }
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
        {note}
      </fieldset>
      {error !== null && <FormError>{error}</FormError>}
      <ShareActions saving={saving} disabled={!changed || !ready} />
    </form>
  );
}

/**
 * The search: the administrator's finds roles (with "All users") by the text here and users by the panel's
 * search; the lead's (`roles` `null`) finds only users (MC-27).
 */
function HolderSearch({
  roles,
  chosen,
  onChange,
}: {
  roles: RoleList | null;
  chosen: readonly Holder[];
  onChange: (chosen: Holder[]) => void;
}) {
  const t = useTranslations('library');
  const locale = LanguageSchema.parse(useLocale());
  const [query, setQuery] = useState('');
  const searched = useDebouncedValue(query.trim(), USER_SEARCH_DELAY_MS);
  const users = useResource(
    () => audienceApi.shareUsers({ query: searched, cursor: null }),
    searched,
    'library',
    useReadErrors(),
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
    <Combobox
      multiple
      items={candidates}
      // The list is already narrowed: roles here, users by the server.
      filter={null}
      value={[...chosen]}
      onValueChange={(next: Holder[], details) => {
        // Esc over the closed list would take every holder away; it closes the dialog.
        if (details.reason === 'escape-key') details.allowPropagation();
        else onChange(next);
      }}
      isItemEqualToValue={(item: Holder, value: Holder) =>
        holderKey(item) === holderKey(value)
      }
      itemToStringLabel={(holder: Holder) => holder.name}
      inputValue={query}
      onInputValueChange={setQuery}
    >
      <ComboboxInput
        // The holders may be read after the dialog has opened, so the field takes focus when it appears.
        autoFocus
        render={<Input className="text-ui" />}
        aria-label={t(lead ? 'share.searchUser' : 'share.search')}
        placeholder={t(
          lead ? 'share.searchUserPlaceholder' : 'share.searchPlaceholder',
        )}
      />
      <ComboboxDropdown
        empty={
          users.status === 'error'
            ? t('share.usersFailed')
            : t('share.noMatches')
        }
      >
        {(holder: Holder) => (
          <ComboboxOption
            key={holderKey(holder)}
            value={holder}
            // The kind is part of the option's name (share-dialog.md, Accessibility).
            aria-label={t('share.option', {
              name: holder.name,
              holder: holder.kind,
            })}
          >
            <HolderIcon kind={holder.kind} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{holder.name}</span>
              {holder.email !== undefined && (
                <span className={cn(CAPTION, 'truncate text-muted-foreground')}>
                  {holder.email}
                </span>
              )}
            </span>
          </ComboboxOption>
        )}
      </ComboboxDropdown>
    </Combobox>
  );
}

function HolderIcon({ kind }: { kind: HolderKind }) {
  const Icon = kind === 'user' ? User : Users;
  return <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />;
}

/** A row per holder, scrolling inside the dialog; a `locked` row says who chose it and changes nothing. */
function HolderRows({
  emptyText,
  chosen,
  locked,
  onLevel,
  onRemove,
}: {
  emptyText: string;
  chosen: readonly Holder[];
  locked: (holder: Holder) => boolean;
  onLevel: (holder: Holder, level: ItemLevel) => void;
  onRemove: (holder: Holder) => void;
}) {
  const t = useTranslations('library');
  if (chosen.length === 0) {
    return <p className={cn(CAPTION, 'text-muted-foreground')}>{emptyText}</p>;
  }
  return (
    <ul
      aria-label={t('share.who')}
      className="flex max-h-60 flex-col overflow-y-auto"
    >
      {chosen.map((holder) => (
        <li
          key={holderKey(holder)}
          className="border-border flex min-h-9 flex-wrap items-center gap-x-2 border-b py-1 text-ui text-foreground last:border-b-0 touch:min-h-10"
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
              className="order-1 shrink-0"
              aria-label={t('share.remove', {
                name: holder.name,
                holder: holder.kind,
              })}
              onClick={() => onRemove(holder)}
            >
              <X aria-hidden />
            </Button>
          )}
          {/* On a narrow screen the level takes a line of its own under the name. */}
          {holder.level !== undefined && (
            <div className="shrink-0 max-md:order-2 max-md:w-full max-md:ps-6">
              {locked(holder) ? (
                t(`share.level.${holder.level}`)
              ) : (
                <LevelSelect
                  name={holder.name}
                  level={holder.level}
                  onChange={(level) => onLevel(holder, level)}
                />
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function LevelSelect({
  name,
  level,
  onChange,
}: {
  name: string;
  level: ItemLevel;
  onChange: (level: ItemLevel) => void;
}) {
  const t = useTranslations('library.share.level');
  return (
    <Select
      value={level}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger aria-label={t('name', { name })} className="h-7 touch:h-9">
        <SelectValue>{t(level)}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end" className="w-72 max-w-full">
        {ItemLevelSchema.options.map((one) => (
          <SelectItem key={one} value={one} label={t(one)}>
            <span className="flex min-w-0 flex-col whitespace-normal">
              {t(one)}
              <span className={cn(CAPTION, 'text-muted-foreground')}>
                {t(`${one}Hint`)}
              </span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * Part 5: a plugin's recipients turn it on themselves; an own record's run it, and only its owner edits it; an app's
 * add records to it.
 */
function Consequence({ kind }: { kind: RecordKind }) {
  const t = useTranslations('library');
  return (
    <FormNote>
      {kind === 'plugin'
        ? t('share.consequence')
        : t('share.consequenceOwn', { kind })}
    </FormNote>
  );
}

export function RowSkeletons() {
  return (
    <div className="flex flex-col gap-2" aria-hidden>
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-5 w-32" />
      <Skeleton className="h-5 w-36" />
    </div>
  );
}

/** The load error: the text and "Retry" in place of the holders. */
export function LoadFailed({
  text,
  onRetry,
}: {
  text: string;
  onRetry: () => void;
}) {
  const t = useTranslations('library');
  return (
    <div className="flex flex-wrap items-center gap-2 text-ui text-muted-foreground">
      {text}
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
