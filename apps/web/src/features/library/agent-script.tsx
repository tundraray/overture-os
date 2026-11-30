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
import { ScriptToggle } from '@/features/chat/cards/script-toggle';
import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { describeApiError } from '@/lib/api/api-request';
import {
  describeLibraryError,
  type LibraryErrorText,
} from '@/features/library/library-errors';
import { logger } from '@/lib/logger';
import { cn } from 'cn';
import { ScriptHead } from './agent-script-change';

/** The fields a form error can name; class and owner are chosen, never typed. */
const TYPED_FIELDS = ['name', 'description', 'input', 'code'] as const;
type TypedField = (typeof TYPED_FIELDS)[number];

const BLANK: Script = {
  name: '',
  description: '',
  input: '',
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
  return (
    <article aria-label={script.name} className="flex flex-col gap-1 py-3">
      <ScriptHead script={script} inSkill={inSkill} />
      {/* Narrower than 768 px the actions go under the code, which keeps the whole width. */}
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <dl className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] gap-x-3">
          <dt className={cn(CAPTION, 'text-muted-foreground pt-1')}>
            {t('fields.code')}
          </dt>
          <ScriptToggle script={script.code} density="ui" />
        </dl>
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
  const tSkill = useTranslations('library.skillFields');
  const tCommon = useTranslations('common');
  const tErrors = useTranslations('errors');
  const id = useId();
  const inSkill = subagents === null;
  const formRef = useRef<HTMLDivElement>(null);
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<TypedField, string>>>({});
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

  function check(): Partial<Record<TypedField, string>> {
    const found: Partial<Record<TypedField, string>> = {};
    for (const issue of ScriptSchema.safeParse(values).error?.issues ?? []) {
      const key = TYPED_FIELDS.find((field) => field === issue.path[0]);
      if (key !== undefined) found[key] ??= t(`errors.${key}`);
    }
    const name = values.name.toLowerCase();
    if (otherNames.some((other) => other.toLowerCase() === name))
      found.name ??= inSkill
        ? tSkill('scriptNameTaken')
        : t('errors.nameTaken');
    return found;
  }

  async function submit() {
    if (saving) return;
    setRefusal(null);
    const found = check();
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    try {
      await onSave(values);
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
        <AdminTextField
          id={`${id}-input`}
          label={t('fields.input')}
          value={values.input}
          error={fieldError('input')}
          onChange={(value) => set('input', value)}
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
        <Field data-invalid={errors.code !== undefined} className="gap-1.5">
          <FieldLabel
            htmlFor={`${id}-code`}
            className="text-sm text-foreground font-medium"
          >
            {t('fields.code')}
          </FieldLabel>
          <Textarea
            id={`${id}-code`}
            spellCheck={false}
            autoComplete="off"
            value={values.code}
            aria-invalid={errors.code !== undefined}
            aria-describedby={`${id}-code-error`}
            onChange={(event) => set('code', event.target.value)}
            className="min-h-[calc(12*22px+18px)] font-mono text-sm leading-[22px]"
          />
          <FieldError id={`${id}-code-error`} className={CAPTION}>
            {errors.code}
          </FieldError>
        </Field>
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
  };
};

/** One open form: the index of the edited script, or `new`. */
type Editing = number | 'new' | null;

/**
 * SC-01 "Scripts · {n}" (self-learning UXRD): each script in its on-a-card variant; whoever edits the agent changes,
 * adds and deletes them in place (SC-02), each change a new version of the record (KD-5).
 */
export function AgentScripts({ scripts, edit }: AgentScriptsProps) {
  const t = useTranslations('library.scripts');
  const tCommon = useTranslations('common');
  const tErrors = useTranslations('errors');
  const sectionRef = useRef<HTMLElement>(null);
  const [editing, setEditing] = useState<Editing>(null);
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
      <h2 className="text-foreground text-base leading-6 font-semibold">
        {t('title', { count: scripts.length })}
      </h2>
      {scripts.length === 0 && (
        <p className="text-muted-foreground text-sm leading-5">{t('empty')}</p>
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
  input,
  code,
  class: scriptClass,
}: Script): SkillScript => ({
  name,
  description,
  input,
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
}: {
  scripts: readonly SkillScript[];
  onChange: (scripts: SkillScript[]) => void;
}) {
  const t = useTranslations('library.scripts');
  const tSkill = useTranslations('library.skillFields');
  const reasonId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const [editing, setEditing] = useState<Editing>(null);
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
        <h2 className="text-foreground text-sm leading-5 font-medium">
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
