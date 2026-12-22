'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { LoaderCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  SKILL_SCRIPTS_MAX,
  ScriptSchema,
  type Script,
  type SkillScript,
} from '@overture-os/contracts';
import {
  AdminRadioField,
  AdminSelectField,
  AdminTextField,
  CAPTION,
  FormError,
} from '@/components/admin-form';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { CodeLines, DisclosureButton } from '@/components/script-toggle';
import { Button } from '@/components/ui/button';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { describeApiError } from '@/lib/api/api-request';
import {
  describeLibraryError,
  type LibraryErrorText,
} from '@/features/library/library-errors';
import { logger } from '@/lib/logger';
import { cn } from '@/lib/utils';
import { ScriptHead, schemaText, scriptParts } from './agent-script-change';
import { scriptSchemaReason } from './script-schema-reason';

/** The fields a form error can name; class and owner are chosen, never typed. */
const TYPED_FIELDS = [
  'name',
  'description',
  'code',
  'inputFields',
  'outputFields',
] as const;
type TypedField = (typeof TYPED_FIELDS)[number];
type SchemaField = Extract<TypedField, 'inputFields' | 'outputFields'>;
type FieldErrors = Partial<Record<TypedField, string>>;

/** A schema field's text parsed as JSON, or `null` when it is not JSON; an empty result schema is no schema. */
function parseSchema(
  text: string,
  optional: boolean,
): { value: unknown } | null {
  if (optional && text.trim() === '') return { value: null };
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    // Not JSON is the author's mistake, shown under the field.
    return null;
  }
}

/** A multiline Mono field of the script form: code and the two schemas (agent-script.md, parts 9 and 12). */
function MonoArea({
  id,
  label,
  hint,
  lines,
  value,
  error,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  /** The least height, in lines. */
  lines: 6 | 12;
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}) {
  const describedBy = [hint === undefined ? null : `${id}-hint`, `${id}-error`]
    .filter((part) => part !== null)
    .join(' ');
  return (
    <Field data-invalid={error !== undefined} className="gap-1.5">
      <FieldLabel htmlFor={id} className="text-ui text-foreground font-medium">
        {label}
      </FieldLabel>
      <Textarea
        id={id}
        spellCheck={false}
        autoComplete="off"
        value={value}
        aria-invalid={error !== undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          'font-mono text-code',
          lines === 12
            ? 'min-h-[calc(12*22px+18px)]'
            : 'min-h-[calc(6*22px+18px)]',
        )}
      />
      {hint !== undefined && (
        <FieldDescription
          id={`${id}-hint`}
          className={cn(CAPTION, 'text-muted-foreground')}
        >
          {hint}
        </FieldDescription>
      )}
      <FieldError id={`${id}-error`} className={CAPTION}>
        {error}
      </FieldError>
    </Field>
  );
}

const BLANK: Script = {
  name: '',
  description: '',
  inputFields: [],
  outputFields: null,
  code: '',
  class: 'read',
  owner: null,
};

/** The on-a-card variant: the script with its code collapsed and, for whoever edits the agent, its actions. */
function ScriptView({
  script,
  actions,
  inSkill = false,
}: {
  script: Script;
  actions: ReactNode;
  inSkill?: boolean;
}) {
  const t = useTranslations('library.scripts');
  const [open, setOpen] = useState(false);
  const blocksId = useId();
  return (
    <article aria-label={script.name} className="flex flex-col gap-1 py-3">
      <ScriptHead script={script} inSkill={inSkill} />
      {/* Narrower than 768 px the actions go under the code, which keeps the whole width. */}
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <DisclosureButton
            open={open}
            controls={blocksId}
            onToggle={() => setOpen((value) => !value)}
          >
            {t(open ? 'hideSchemas' : 'showSchemas')}
          </DisclosureButton>
          {open && (
            <div id={blocksId} className="flex flex-col gap-2">
              {scriptParts(script).map(
                ({ part, text }) =>
                  text !== null && (
                    <div key={part} className="flex min-w-0 flex-col gap-1">
                      <p className={cn(CAPTION, 'text-muted-foreground')}>
                        {t(`fields.${part}`)}
                      </p>
                      <CodeLines
                        text={text}
                        label={t(`fields.${part}`)}
                        density="ui"
                      />
                    </div>
                  ),
              )}
            </div>
          )}
        </div>
        {actions}
      </div>
    </article>
  );
}

type ScriptFormProps = {
  initial: Script;
  /** The deep agent's subagents, for "Who calls it"; `null` — in a skill, where a script has no owner. */
  subagents: readonly string[] | null;
  /** Names of the other scripts: a name is not repeated (case aside, as the server compares). */
  otherNames: readonly string[];
  onSave: (script: Script) => Promise<void>;
  onCancel: () => void;
  /** Only where a save goes to the server: a version conflict offers "Reload". */
  onReread?: () => Promise<void>;
};

/**
 * The edit variant (agent-script.md): the fields are checked by `ScriptSchema` before the request; a refusal keeps them.
 * In a skill it sits inside the skill editor's form, so it is a group, not a nested form: Enter in a line field
 * and "Done" finish the script instead of saving the skill.
 */
function ScriptForm({
  initial,
  subagents,
  otherNames,
  onSave,
  onCancel,
  onReread,
}: ScriptFormProps) {
  const t = useTranslations('library.scripts');
  const tLibrary = useTranslations('library');
  const tSkill = useTranslations('library.skillFields');
  const tCommon = useTranslations('common');
  const tErrors = useTranslations('errors');
  const id = useId();
  const inSkill = subagents === null;
  const formRef = useRef<HTMLDivElement>(null);
  const [values, setValues] = useState(initial);
  const [schemas, setSchemas] = useState<Record<SchemaField, string>>({
    inputFields: schemaText(initial.inputFields),
    outputFields:
      initial.outputFields === null ? '' : schemaText(initial.outputFields),
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [refusal, setRefusal] = useState<LibraryErrorText | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    formRef.current?.querySelector('input')?.focus();
  }, []);
  useEffect(() => {
    formRef.current
      ?.querySelector<HTMLElement>('[aria-invalid="true"]')
      ?.focus();
  }, [errors]);

  const set = <Key extends keyof Script>(key: Key, value: Script[Key]) =>
    setValues((current) => ({ ...current, [key]: value }));
  const fieldError = (key: TypedField) => errors[key];

  const schemaError = (field: SchemaField, reason: string): string =>
    t(`errors.${field}`, { reason });

  /** The script the form holds, or the errors that keep it from the request. */
  function check(): { script: Script } | { errors: FieldErrors } {
    const found: FieldErrors = {};
    const input = parseSchema(schemas.inputFields, false);
    const output = parseSchema(schemas.outputFields, true);
    if (input === null)
      found.inputFields = schemaError('inputFields', t('errors.notJson'));
    if (output === null)
      found.outputFields = schemaError('outputFields', t('errors.notJson'));
    const parsed = ScriptSchema.safeParse({
      ...values,
      inputFields: input === null ? [] : input.value,
      outputFields: output === null ? null : output.value,
    });
    const issues = parsed.error?.issues ?? [];
    for (const issue of issues) {
      const key = TYPED_FIELDS.find((field) => field === issue.path[0]);
      if (key !== undefined && key !== 'inputFields' && key !== 'outputFields')
        found[key] ??= t(`errors.${key}`);
    }
    for (const [key, parsedSchema] of [
      ['inputFields', input],
      ['outputFields', output],
    ] as const) {
      const fieldIssues = issues.filter((issue) => issue.path[0] === key);
      if (fieldIssues.length > 0)
        found[key] ??= schemaError(
          key,
          scriptSchemaReason(tLibrary, fieldIssues, parsedSchema?.value),
        );
    }
    const name = values.name.toLowerCase();
    if (otherNames.some((other) => other.toLowerCase() === name))
      found.name ??= inSkill
        ? tSkill('scriptNameTaken')
        : t('errors.nameTaken');
    return parsed.success && Object.keys(found).length === 0
      ? { script: parsed.data }
      : { errors: found };
  }

  async function submit() {
    if (saving) return;
    setRefusal(null);
    const checked = check();
    if ('errors' in checked) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await onSave(checked.script);
    } catch (error) {
      // `recordAction` has logged the refusal.
      setRefusal(describeLibraryError(tErrors, error, { where: 'script' }));
      setSaving(false);
    }
  }

  async function reread() {
    if (onReread === undefined) return;
    setSaving(true);
    try {
      await onReread();
    } catch (error) {
      logger.warn('library: record reread failed', describeApiError(error));
      setRefusal(describeLibraryError(tErrors, error, { where: 'script' }));
      setSaving(false);
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement))
      return;
    event.preventDefault();
    void submit();
  };

  return (
    <div
      ref={formRef}
      role="group"
      aria-label={values.name === '' ? t('add') : values.name}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-3 py-3"
    >
      <fieldset disabled={saving} className="contents">
        <AdminTextField
          id={`${id}-name`}
          label={t('fields.name')}
          hint={t('fields.nameHint')}
          mono
          value={values.name}
          error={fieldError('name')}
          onChange={(value) => set('name', value)}
        />
        <AdminTextField
          id={`${id}-description`}
          label={t('fields.description')}
          hint={t('fields.descriptionHint')}
          value={values.description}
          error={fieldError('description')}
          onChange={(value) => set('description', value)}
        />
        <MonoArea
          id={`${id}-input`}
          label={t('fields.inputSchema')}
          hint={t('fields.inputSchemaHint')}
          lines={6}
          value={schemas.inputFields}
          error={fieldError('inputFields')}
          onChange={(value) =>
            setSchemas((current) => ({ ...current, inputFields: value }))
          }
        />
        <MonoArea
          id={`${id}-output`}
          label={t('fields.outputSchema')}
          hint={t('fields.outputSchemaHint')}
          lines={6}
          value={schemas.outputFields}
          error={fieldError('outputFields')}
          onChange={(value) =>
            setSchemas((current) => ({ ...current, outputFields: value }))
          }
        />
        {subagents !== null && (
          <AdminSelectField
            id={`${id}-owner`}
            label={t('fields.owner')}
            value={values.owner ?? ''}
            emptyText={t('fields.ownerSelf')}
            options={[
              { value: '', label: t('fields.ownerSelf') },
              ...[...subagents]
                .sort((a, b) => a.localeCompare(b))
                .map((name) => ({
                  value: name,
                  label: t('fields.ownerSubagent', { name }),
                })),
            ]}
            onChange={(value) => set('owner', value === '' ? null : value)}
            error={undefined}
          />
        )}
        <AdminRadioField
          label={t('fields.class')}
          value={values.class}
          options={[
            { value: 'read', label: t('fields.classRead') },
            { value: 'write', label: t('fields.classWrite') },
          ]}
          onChange={(value) => set('class', value)}
        />
        <MonoArea
          id={`${id}-code`}
          label={t('fields.code')}
          lines={12}
          value={values.code}
          error={fieldError('code')}
          onChange={(value) => set('code', value)}
        />
      </fieldset>
      {refusal !== null && (
        <FormError>
          {refusal.text}
          {refusal.place.at === 'conflict' && onReread !== undefined && (
            <>
              {' '}
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0"
                disabled={saving}
                onClick={() => void reread()}
              >
                {t('reread')}
              </Button>
            </>
          )}
        </FormError>
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          disabled={saving}
          onClick={() => void submit()}
        >
          {saving && <LoaderCircle className="animate-spin" aria-hidden />}
          {inSkill ? tSkill('scriptDone') : t('save')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={saving}
          onClick={onCancel}
        >
          {tCommon('cancel')}
        </Button>
      </div>
    </div>
  );
}

export type AgentScriptsProps = {
  scripts: readonly Script[];
  /** For whoever edits the agent; absent — the section is read-only (AC-24.2). */
  edit?: {
    subagents: readonly string[];
    /** Saves the whole list by the record's `PUT`. */
    onSave: (scripts: Script[]) => Promise<void>;
    /** Reads the record again after a version conflict (MC-15 "Reload"). */
    onReread: () => Promise<void>;
    /** A script's form opened or closed. */
    onFormOpen: (open: boolean) => void;
  };
};

/** One open form: the index of the edited script, or `new`. */
type Editing = number | 'new' | null;

/** The one open form of a list of `count` scripts; `onFormOpen` learns when it opens and closes. */
function useScriptEditing(
  count: number,
  onFormOpen: ((open: boolean) => void) | undefined,
) {
  const [chosen, setEditing] = useState<Editing>(null);
  // Discarding the changes or reading the record again can take the edited script away, and its form with it.
  const editing = typeof chosen === 'number' && chosen >= count ? null : chosen;
  const open = editing !== null;
  useEffect(() => onFormOpen?.(open), [open, onFormOpen]);
  return [editing, setEditing] as const;
}

/**
 * SC-01 "Scripts · {n}" (self-learning UXRD): each script in its on-a-card variant; whoever edits the agent changes,
 * adds and deletes them in place (SC-02), each change a new version of the record (KD-5).
 */
export function AgentScripts({ scripts, edit }: AgentScriptsProps) {
  const t = useTranslations('library.scripts');
  const tCommon = useTranslations('common');
  const tErrors = useTranslations('errors');
  const sectionRef = useRef<HTMLElement>(null);
  const [editing, setEditing] = useScriptEditing(
    scripts.length,
    edit?.onFormOpen,
  );
  const [deleting, setDeleting] = useState<number | null>(null);
  /** The last delete was refused for a version conflict: closing the dialog re-reads the record. */
  const deleteConflict = useRef(false);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (saved === null) return;
    sectionRef.current
      ?.querySelector<HTMLElement>(`[data-script-edit="${saved}"]`)
      ?.focus();
    const timer = setTimeout(() => setSaved(null), 4000);
    return () => clearTimeout(timer);
  }, [saved]);

  if (edit === undefined && scripts.length === 0) return null;

  async function saveAt(at: Editing, script: Script): Promise<void> {
    await edit?.onSave(
      at === 'new'
        ? [...scripts, script]
        : scripts.map((current, index) => (index === at ? script : current)),
    );
    setEditing(null);
    setSaved(script.name);
  }

  const form = (at: Editing, initial: Script) => (
    <ScriptForm
      initial={initial}
      subagents={edit?.subagents ?? []}
      otherNames={scripts
        .filter((_, index) => index !== at)
        .map((script) => script.name)}
      onSave={(script) => saveAt(at, script)}
      onCancel={() => setEditing(null)}
      onReread={async () => {
        await edit?.onReread();
        setEditing(null);
      }}
    />
  );

  return (
    <section ref={sectionRef} className="flex flex-col gap-1">
      <h2 className="text-foreground text-heading font-semibold">
        {t('title', { count: scripts.length })}
      </h2>
      {scripts.length === 0 && (
        <p className="text-muted-foreground text-body">{t('empty')}</p>
      )}
      <div className="divide-border flex flex-col divide-y">
        {scripts.map((script, index) =>
          editing === index ? (
            <div key={script.name}>{form(index, script)}</div>
          ) : (
            <div key={script.name}>
              <ScriptView
                script={script}
                actions={
                  edit !== undefined && (
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        data-script-edit={script.name}
                        aria-label={t('editNamed', { name: script.name })}
                        disabled={editing !== null}
                        onClick={() => setEditing(index)}
                      >
                        {t('edit')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t('deleteNamed', { name: script.name })}
                        disabled={editing !== null}
                        onClick={() => setDeleting(index)}
                      >
                        {t('delete')}
                      </Button>
                    </div>
                  )
                }
              />
              {saved === script.name && (
                <p
                  role="status"
                  className={cn(CAPTION, 'text-muted-foreground pb-2')}
                >
                  {tCommon('saved')}
                </p>
              )}
            </div>
          ),
        )}
        {editing === 'new' && form('new', BLANK)}
      </div>
      {edit !== undefined && editing === null && (
        <Button
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => setEditing('new')}
        >
          {t('add')}
        </Button>
      )}
      {edit !== undefined && (
        <ConfirmDialog
          open={deleting !== null}
          onOpenChange={(open) => {
            if (open) return;
            setDeleting(null);
            if (!deleteConflict.current) return;
            deleteConflict.current = false;
            edit.onReread().catch((error: unknown) => {
              logger.warn(
                'library: record reread failed',
                describeApiError(error),
              );
            });
          }}
          title={t('deleteTitle', {
            name: deleting === null ? '' : (scripts[deleting]?.name ?? ''),
          })}
          body={t('deleteBody')}
          confirmLabel={t('delete')}
          onConfirm={() =>
            edit.onSave(scripts.filter((_, index) => index !== deleting))
          }
          refusalText={(cause) => {
            const refusal = describeLibraryError(tErrors, cause, {
              where: 'script',
            });
            deleteConflict.current = refusal.place.at === 'conflict';
            return refusal.text;
          }}
        />
      )}
    </section>
  );
}

/** A skill's script as the shared form and view hold it: a skill's script has no owner. */
const asScript = (script: SkillScript): Script => ({ ...script, owner: null });

const asSkillScript = ({
  name,
  description,
  inputFields,
  outputFields,
  code,
  class: scriptClass,
}: Script): SkillScript => ({
  name,
  description,
  inputFields,
  outputFields,
  code,
  class: scriptClass,
});

/**
 * SE-05 "Scripts · {n}" (plugins UXRD; agent-script.md, the in-a-skill variant): "Done" and "Delete" change only the
 * skill's unsaved form, without a confirmation; the version is created by the editor's save panel (KD-5).
 */
export function SkillScripts({
  scripts,
  onChange,
  onFormOpen,
}: {
  scripts: readonly SkillScript[];
  onChange: (scripts: SkillScript[]) => void;
  /** A script's form opened or closed. */
  onFormOpen: (open: boolean) => void;
}) {
  const t = useTranslations('library.scripts');
  const tSkill = useTranslations('library.skillFields');
  const reasonId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const [editing, setEditing] = useScriptEditing(scripts.length, onFormOpen);
  /** The script whose "Edit" takes the focus once its form closes. */
  const [done, setDone] = useState<string | null>(null);
  const full = scripts.length >= SKILL_SCRIPTS_MAX;

  useEffect(() => {
    if (done === null) return;
    sectionRef.current
      ?.querySelector<HTMLElement>(`[data-script-edit="${done}"]`)
      ?.focus();
  }, [done]);

  const finish = (at: Editing, script: Script): Promise<void> => {
    const next = asSkillScript(script);
    onChange(
      at === 'new'
        ? [...scripts, next]
        : scripts.map((current, index) => (index === at ? next : current)),
    );
    setEditing(null);
    setDone(next.name);
    return Promise.resolve();
  };

  const form = (at: Editing, initial: Script) => (
    <ScriptForm
      initial={initial}
      subagents={null}
      otherNames={scripts
        .filter((_, index) => index !== at)
        .map((script) => script.name)}
      onSave={(script) => finish(at, script)}
      onCancel={() => setEditing(null)}
    />
  );

  return (
    <section ref={sectionRef} className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-foreground text-ui font-medium">
          {t('title', { count: scripts.length })}
        </h2>
        {editing === null && (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-disabled={full}
              aria-describedby={full ? reasonId : undefined}
              title={
                full
                  ? tSkill('scriptsLimit', { max: SKILL_SCRIPTS_MAX })
                  : undefined
              }
              onClick={() => {
                if (!full) setEditing('new');
              }}
            >
              {t('add')}
            </Button>
            {full && (
              <span id={reasonId} className="sr-only">
                {tSkill('scriptsLimit', { max: SKILL_SCRIPTS_MAX })}
              </span>
            )}
          </>
        )}
      </div>
      {scripts.length === 0 && editing === null && (
        <p className={cn(CAPTION, 'text-muted-foreground')}>
          {tSkill('scriptsEmpty')}
        </p>
      )}
      <div className="divide-border flex flex-col divide-y">
        {scripts.map((script, index) =>
          editing === index ? (
            <div key={script.name}>{form(index, asScript(script))}</div>
          ) : (
            <ScriptView
              key={script.name}
              script={asScript(script)}
              inSkill
              actions={
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-script-edit={script.name}
                    aria-label={t('editNamed', { name: script.name })}
                    disabled={editing !== null}
                    onClick={() => setEditing(index)}
                  >
                    {t('edit')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={t('deleteNamed', { name: script.name })}
                    disabled={editing !== null}
                    onClick={() =>
                      onChange(scripts.filter((_, other) => other !== index))
                    }
                  >
                    {t('delete')}
                  </Button>
                </div>
              }
            />
          ),
        )}
        {editing === 'new' && form('new', BLANK)}
      </div>
    </section>
  );
}

/** "Scripts" on a skill's page (skill-record.md): the on-a-card variant without actions. */
export function SkillScriptsView({
  scripts,
}: {
  scripts: readonly SkillScript[];
}) {
  return (
    <div className="divide-border flex flex-col divide-y">
      {scripts.map((script) => (
        <ScriptView
          key={script.name}
          script={asScript(script)}
          inSkill
          actions={null}
        />
      ))}
    </div>
  );
}
