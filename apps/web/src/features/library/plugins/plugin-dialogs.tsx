'use client';

import {
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import { Combobox } from '@base-ui/react/combobox';
import { useLocale, useTranslations } from 'next-intl';
import { LoaderCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import {
  RECORD_DESCRIPTION_MAX_LENGTH,
  RECORD_NAME_MAX_LENGTH,
  type CopyResult,
  type RecordSummary,
} from '@overture-os/contracts';
import { CAPTION, FormError } from '@/components/admin-form';
import { useShellServices } from '@/features/shell/shell-actions';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { builtinName } from '@/i18n/builtin-name';
import type { Locale } from '@/i18n/pick-locale';
import { libraryApi } from '@/features/library/library-api';
import { describeLibraryError } from '@/features/library/library-errors';
import { recordAction } from '@/features/library/record-action';
import { recordPath } from '@/lib/shell-route';
import { cn } from 'cn';
import { validateRecordText } from '../agent-fields';
import { RECORD_KIND_ICON } from '../record-label';
import { useLeaveThenGo } from '../use-in-chat';

/**
 * The plugin's dialogs (plugins UXRD NP-01, AP-01; design-web.md KD-10): "New plugin" and "Add to plugin",
 * both forms of settings-form in a dialog that takes the whole screen below 768 px.
 */

/** "New plugin" and "Add to plugin" show only to whom the session gives the right (KD-10). */
export function useMayLeadPlugins(): boolean {
  const { currentUser } = useShellServices();
  return useStore(
    currentUser,
    (state) =>
      state.user !== null && (state.user.managePlugins || state.user.isAdmin),
  );
}

/** The plugins the viewer leads, by name: "Add to plugin" exists only while there is one (KD-10). */
export function useLedPlugins(): RecordSummary[] {
  const { libraryIndex } = useShellServices();
  const records = useStore(libraryIndex, (state) => state.records);
  const mayLead = useMayLeadPlugins();
  const locale = useLocale();
  return useMemo(
    () =>
      !mayLead || records === null
        ? []
        : byShownName(
            [...records.values()].filter(
              (record) => record.kind === 'plugin' && record.canEdit,
            ),
            locale,
          ),
    [mayLead, records, locale],
  );
}

const byShownName = (rows: RecordSummary[], locale: Locale): RecordSummary[] =>
  rows.sort((a, b) =>
    builtinName(a, locale).localeCompare(builtinName(b, locale), locale),
  );

/** The names of the links a copy lost, as the viewer's list names them; an id it does not hold is left out (Flow 3). */
export function droppedNames(
  result: CopyResult,
  records: ReadonlyMap<string, RecordSummary> | null,
): string[] {
  return [...result.removedAgents, ...result.removedSkills].flatMap(
    (id) => records?.get(id)?.name ?? [],
  );
}

type TextInputProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error: ReactNode;
  hint?: string;
  maxLength: number;
  multiline?: boolean;
};

/** A text field of settings-form at comfortable density: label, input, hint and the field's error. */
export function TextInput({
  label,
  value,
  onChange,
  error,
  hint,
  maxLength,
  multiline = false,
}: TextInputProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const invalid = error !== undefined && error !== null;
  const describedBy =
    [hint === undefined ? null : hintId, invalid ? errorId : null]
      .filter((part) => part !== null)
      .join(' ') || undefined;
  const shared = {
    id,
    value,
    maxLength,
    'aria-invalid': invalid,
    'aria-describedby': describedBy,
  };
  return (
    <Field data-invalid={invalid} className="gap-1.5">
      <FieldLabel
        htmlFor={id}
        className="text-foreground text-sm leading-5 font-medium"
      >
        {label}
      </FieldLabel>
      {multiline ? (
        <Textarea
          {...shared}
          className="text-sm md:text-sm"
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <Input
          {...shared}
          autoComplete="off"
          className="h-9 text-sm md:text-sm"
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {hint !== undefined && (
        <FieldDescription
          id={hintId}
          className={cn(CAPTION, 'text-muted-foreground')}
        >
          {hint}
        </FieldDescription>
      )}
      <FieldError id={errorId} className={CAPTION}>
        {error}
      </FieldError>
    </Field>
  );
}

function SubmitButton({ pending, label }: { pending: boolean; label: string }) {
  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending && <LoaderCircle aria-hidden className="animate-spin" />}
      {label}
    </Button>
  );
}

function CancelButton({ pending }: { pending: boolean }) {
  const t = useTranslations('library');
  return (
    <DialogClose
      render={<Button type="button" variant="outline" size="sm" />}
      disabled={pending}
    >
      {t('cancel')}
    </DialogClose>
  );
}

type DialogProps = { open: boolean; onOpenChange: (open: boolean) => void };

/**
 * NP-01 "New plugin": "Name" and "Description", one `POST /api/library` of kind `plugin`, then the new plugin's page
 * with its first, empty version (AC-08.1). A taken name is the field's error MC-26 (AC-08.2).
 */
export function NewPluginDialog({ open, onOpenChange }: DialogProps) {
  const t = useTranslations('library');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <DialogContent size="wide">
          <DialogHeader>
            <DialogTitle>{t('newPlugin.title')}</DialogTitle>
          </DialogHeader>
          <NewPluginForm onDone={() => onOpenChange(false)} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function NewPluginForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations('library');
  const tErrors = useTranslations('errors');
  const { libraryIndex } = useShellServices();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<
    Partial<Record<'name' | 'description', ReactNode>>
  >({});
  const [formError, setFormError] = useState<ReactNode>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) return;
    const checked = validateRecordText({ name, description });
    setErrors(checked);
    setFormError(null);
    if (Object.keys(checked).length > 0) {
      requestAnimationFrame(() =>
        formRef.current
          ?.querySelector<HTMLElement>('[aria-invalid="true"]')
          ?.focus(),
      );
      return;
    }
    setPending(true);
    try {
      const plugin = await recordAction(
        { recordId: null, kind: 'plugin', action: 'create', version: null },
        () =>
          libraryApi.create({
            kind: 'plugin',
            name: name.trim(),
            description: description.trim(),
          }),
      );
      void libraryIndex.refresh();
      onDone();
      router.push(recordPath(plugin.id));
    } catch (cause) {
      // `recordAction` has logged the refusal.
      const refusal = describeLibraryError(tErrors, cause, {
        where: 'new_plugin',
        name: name.trim(),
      });
      if (refusal.place.at === 'field' && refusal.place.field === 'name')
        setErrors({ name: refusal.text });
      else setFormError(refusal.text);
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
    >
      <TextInput
        label={t('fields.name')}
        value={name}
        maxLength={RECORD_NAME_MAX_LENGTH}
        error={errors.name}
        onChange={(next) => {
          setName(next);
          setErrors((current) => ({ ...current, name: undefined }));
        }}
      />
      <TextInput
        label={t('fields.description')}
        value={description}
        hint={t('newPlugin.descriptionHint')}
        maxLength={RECORD_DESCRIPTION_MAX_LENGTH}
        error={errors.description}
        multiline
        onChange={(next) => {
          setDescription(next);
          setErrors((current) => ({ ...current, description: undefined }));
        }}
      />
      {formError !== null && <FormError>{formError}</FormError>}
      <DialogFooter>
        <CancelButton pending={pending} />
        <SubmitButton pending={pending} label={t('newPlugin.create')} />
      </DialogFooter>
    </form>
  );
}

/** What the dialog copies: a library row or a record page of the viewer's own record. */
type CopiedRecord = Pick<
  RecordSummary,
  'id' | 'kind' | 'name' | 'builtinKey' | 'plugin'
>;

export type AddToPluginDialogProps = DialogProps &
  (
    | {
        /** From the menu of one's own record: the field "Plugin" chooses a plugin the viewer leads. */
        record: CopiedRecord;
        plugin?: never;
        onAdded?: never;
      }
    | {
        /** From the plugin's page: the field "Record" chooses one's own record. */
        plugin: { id: string; name: string };
        /** The copy is made; the page re-reads itself and marks the new row. */
        onAdded: (result: CopyResult) => void;
        record?: never;
      }
  );

/**
 * AP-01 "Add to plugin": one search field and a copy into the plugin (`POST …/copy` with `pluginId`). Built-in
 * records and other plugins' records are not offered (AC-10.4). A name the plugin already has is the field's error
 * MC-25 (AC-10.3). From the record's menu the notice MC-25 names the lost links and opens the plugin.
 */
export function AddToPluginDialog(props: AddToPluginDialogProps) {
  const t = useTranslations('library');
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open && (
        <DialogContent size="wide">
          <DialogHeader>
            <DialogTitle>{t('addToPlugin.title')}</DialogTitle>
          </DialogHeader>
          <AddToPluginForm {...props} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function AddToPluginForm(props: AddToPluginDialogProps) {
  const t = useTranslations('library');
  const tErrors = useTranslations('errors');
  const { libraryIndex } = useShellServices();
  const records = useStore(libraryIndex, (state) => state.records);
  const locale = useLocale();
  const router = useRouter();
  const leaveThenGo = useLeaveThenGo();
  const ledPlugins = useLedPlugins();
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const choosesPlugin = props.record !== undefined;
  const candidates = useMemo(
    () =>
      choosesPlugin
        ? ledPlugins
        : byShownName(
            [...(records?.values() ?? [])].filter(
              (row) => row.mine && row.plugin === null && row.kind !== 'plugin',
            ),
            locale,
          ),
    [choosesPlugin, ledPlugins, records, locale],
  );
  const [chosen, setChosen] = useState<RecordSummary | null>(null);
  const [fieldError, setFieldError] = useState<ReactNode>(null);
  const [formError, setFormError] = useState<ReactNode>(null);
  const [pending, setPending] = useState(false);
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending || chosen === null) return;
    const source: CopiedRecord = props.record ?? chosen;
    const plugin = props.plugin ?? {
      id: chosen.id,
      name: builtinName(chosen, locale),
    };
    const name = builtinName(source, locale);
    setFieldError(null);
    setFormError(null);
    setPending(true);
    try {
      const result = await recordAction(
        {
          recordId: source.id,
          kind: source.kind,
          action: 'copy',
          version: null,
        },
        () => libraryApi.copyToPlugin(source.id, plugin.id, locale),
      );
      void libraryIndex.refresh();
      props.onOpenChange(false);
      const added = t('addToPlugin.added', { name, plugin: plugin.name });
      if (props.onAdded !== undefined) {
        toast.success(added);
        props.onAdded(result);
        return;
      }
      const dropped = droppedNames(result, records);
      toast.success(added, {
        description:
          dropped.length === 0
            ? undefined
            : t('addToPlugin.dropped', {
                name,
                names: dropped.join(', '),
                kind: source.kind,
              }),
        action: {
          label: t('addToPlugin.openPlugin'),
          onClick: () => leaveThenGo(() => router.push(recordPath(plugin.id))),
        },
      });
    } catch (cause) {
      // `recordAction` has logged the refusal.
      const refusal = describeLibraryError(tErrors, cause, {
        where: 'add_to_plugin',
        kind: source.kind,
        name,
      });
      if (refusal.place.at === 'field') {
        setFieldError(refusal.text);
        inputRef.current?.focus();
      } else setFormError(refusal.text);
    } finally {
      setPending(false);
    }
  }

  const label = choosesPlugin
    ? t('addToPlugin.plugin')
    : t('addToPlugin.record');
  const invalid = fieldError !== null;
  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
    >
      <Field data-invalid={invalid} className="gap-1.5">
        <FieldLabel
          htmlFor={id}
          className="text-foreground text-sm leading-5 font-medium"
        >
          {label}
        </FieldLabel>
        <Combobox.Root
          items={candidates}
          value={chosen}
          onValueChange={(next: RecordSummary | null) => {
            setChosen(next);
            setFieldError(null);
          }}
          isItemEqualToValue={(item: RecordSummary, value: RecordSummary) =>
            item.id === value.id
          }
          itemToStringLabel={(row: RecordSummary) => builtinName(row, locale)}
        >
          <Combobox.Input
            id={id}
            ref={inputRef}
            render={<Input className="h-9 text-sm md:text-sm" />}
            placeholder={
              choosesPlugin
                ? t('addToPlugin.findPlugin')
                : t('addToPlugin.findRecord')
            }
            aria-invalid={invalid}
            aria-describedby={invalid ? `${hintId} ${errorId}` : hintId}
          />
          <Combobox.Portal>
            <Combobox.Positioner sideOffset={4} className="isolate z-50">
              <Combobox.Popup className="bg-popover text-popover-foreground ring-foreground/10 max-h-[min(var(--available-height),16rem)] w-(--anchor-width) overflow-y-auto rounded-lg p-1 shadow-md ring-1">
                <Combobox.Empty
                  className={cn(
                    CAPTION,
                    'text-muted-foreground px-2 py-1.5 empty:hidden',
                  )}
                >
                  {t('addToPlugin.none')}
                </Combobox.Empty>
                <Combobox.List>
                  {(row: RecordSummary) => (
                    <ChoiceItem key={row.id} row={row} locale={locale} />
                  )}
                </Combobox.List>
              </Combobox.Popup>
            </Combobox.Positioner>
          </Combobox.Portal>
        </Combobox.Root>
        <div
          id={hintId}
          className={cn(CAPTION, 'text-muted-foreground flex flex-col gap-1')}
        >
          <p>{t('addToPlugin.copyHint')}</p>
          <p>{t('addToPlugin.otherHint')}</p>
        </div>
        <FieldError id={errorId} className={CAPTION}>
          {fieldError}
        </FieldError>
      </Field>
      {formError !== null && <FormError>{formError}</FormError>}
      <DialogFooter>
        <CancelButton pending={pending} />
        <SubmitButton pending={pending} label={t('addToPlugin.add')} />
      </DialogFooter>
    </form>
  );
}

/** A choice of AP-01: the kind's icon and the shown name. */
function ChoiceItem({ row, locale }: { row: RecordSummary; locale: Locale }) {
  const Icon = RECORD_KIND_ICON[row.kind];
  return (
    <Combobox.Item
      value={row}
      className="data-highlighted:bg-accent data-highlighted:text-accent-foreground flex cursor-default items-center gap-2 rounded-md px-2 py-1 text-sm outline-hidden select-none touch:min-h-10"
    >
      <Icon aria-hidden className="text-muted-foreground size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">
        {builtinName(row, locale)}
      </span>
    </Combobox.Item>
  );
}
