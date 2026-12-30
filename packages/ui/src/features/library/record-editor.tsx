'use client';

import {
  type EditorMode,
  adminLibraryTabPath,
  adminRecordPath,
  LIBRARY_PATH,
  recordPath,
  canUseInChat,
  libraryClientOf,
} from '@overture-os/client';
import { cn } from '../../utils';
import { builtinName } from '../../builtin-name';
import { isSaveShortcut } from '../../keyboard-shortcuts';
import { SCREEN_EDIT } from '../../documents/leave-guard';
import { useAppPlatform } from '../../app-platform';
import { FormError, FormNote } from '../../form-feedback';
import { focusShellTarget } from '../../focus';
import { PageFooter } from '../../page-container';
import { useShellServices } from '../../lib/shell/shell-services';
import { describeLibraryError, type LibraryErrorText } from './library-errors';
import {
  changedFieldLabel,
  type EditorDefinition,
  type EditorRecord,
} from './record-rules';
import { RecordLabel } from './record-label';
import { useInChat } from './use-in-chat';
import { useAdminTitles } from '../../lib/shell/use-admin-titles';
import { PageHeader } from '../../page-header';
import { ThreadNotice } from '../../thread-notice';
import { RecordConflictError, useRecordAction } from './record-action';
import { useCopyRecord } from './copy-record';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useLocale, useTranslations } from 'use-intl';
import { toast } from 'sonner';
import {
  ALL_SERVERS,
  LanguageSchema,
  type RecordDetail,
} from '@overture-os/contracts';
import {
  AgentFields,
  SkillFields,
  validateAgent,
  validateSkill,
  type AgentField,
  type AgentFieldErrors,
  type EditorChoices,
  useFieldCandidates,
} from './agent-fields';
import { EditorHeaderActions } from './editor-header';
import { ConflictBlock, SavePanel } from './save-panel';
import { useHeldRecord } from './use-held-record';
import { useRecordForm } from './use-record-form';
import { leaveTo } from '../../lib/shell/leave-to';
import { useFollowUp } from '../../lib/shell/use-follow-up';

/** The editor's two starts: an own agent or skill as saved, or the blank definition of a new one (KD-5). */
export type RecordEditorSource =
  { saved: EditorRecord } | { blank: EditorDefinition };

export type RecordEditorProps = {
  /** `user` — the owner in the library; `system` — the administrator on a company record in the panel (AL-02). */
  mode: EditorMode;
  source: RecordEditorSource;
  choices: EditorChoices;
  /** What the page took on mount (`useCreatedHandoff`): the record was just created on the previous address. */
  created: boolean;
};

/** Server errors at a field of the form; the rest show above the panel. */
function fieldErrorOf(error: LibraryErrorText | null): AgentFieldErrors {
  if (error === null || error.place.at !== 'field') return {};
  return { [error.place.field]: error.text };
}

/** The system a 422 `server_not_allowed` is about: the first ticked one outside the author's systems. */
function refusedServer(
  definition: EditorDefinition,
  allowed: readonly string[],
): { server?: string } {
  if (definition.kind !== 'agent') return {};
  const server = definition.content.servers.find(
    (name) => name !== ALL_SERVERS && !allowed.includes(name),
  );
  return server === undefined ? {} : { server };
}

function formErrorOf(error: LibraryErrorText | null): ReactNode {
  if (error === null || error.place.at === 'screen') return null;
  if (Object.keys(fieldErrorOf(error)).length > 0) return null;
  return error.text;
}

/**
 * Whether the record was just created on the previous address (design-web.md, KD-6), read when the page component
 * mounts, before the page's data is read, so leaving during loading or after a failed read still drops it. The
 * read has no side effect (a StrictMode double mount runs it twice); the handoff is taken once in an effect. A
 * handoff of another page is dropped there too: that page was left.
 */
export function useCreatedHandoff(page: string | null): boolean {
  const { createdHandoff } = useShellServices();
  const [created] = useState(
    () => page !== null && createdHandoff.getState().page === page,
  );
  const taken = useRef(false);
  useEffect(() => {
    if (taken.current || page === null) return;
    taken.current = true;
    createdHandoff.take(page);
  }, [page, createdHandoff]);
  return created;
}

/**
 * The record editor (design-web.md, KD-3, Flow 1; record-editor.md; UXRD ED-01): the form's state is
 * `useRecordForm`, the saves go through `recordAction`, and nothing leaves the editor as an event — it
 * calls the library client and moves between addresses itself. A save carries only the form's version
 * (Invariant 2); an error, a conflict or a refusal never touches the typed values (Invariant 1). While the
 * form has changes or a script is under edit, `leaveGuard` holds them. Text written by other users is rendered as text only.
 */
export function RecordEditor({
  mode,
  source,
  choices,
  created,
}: RecordEditorProps) {
  const recordAction = useRecordAction();
  const system = mode === 'system';
  const client = libraryClientOf(mode);
  const { libraryIndex, leaveGuard, announcer, createdHandoff } =
    useShellServices();
  const inChat = useInChat();
  const platform = useAppPlatform();
  const { replaceAddress, logger } = platform;
  const followUp = useFollowUp();
  const copy = useCopyRecord();
  const copyErrorId = useId();
  const formId = useId();
  const locale = LanguageSchema.parse(useLocale());
  const t = useTranslations('errors');
  const tLibrary = useTranslations('library');
  const titles = useAdminTitles();
  const { state, view, dispatch } = useRecordForm(source);
  const { saved, values, base } = state;
  const [checked, setChecked] = useState<AgentFieldErrors>({});
  const [conflictError, setConflictError] =
    useState<RecordConflictError | null>(null);
  const [gone, setGone] = useState(false);
  /** A script of the skill is under edit: its text is not in the form yet, so the skill is not saved without it. */
  const [scriptOpen, setScriptOpen] = useState(false);
  /** Grows with every set of field errors shown, so focus moves to the first of them again. */
  const [errorsShown, setErrorsShown] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const nextStepRef = useRef<HTMLButtonElement>(null);
  // record-editor.md, the in-a-plugin variant: a plugin's record its lead or an administrator edits.
  const plugin = saved?.plugin ?? null;
  const candidates = useFieldCandidates(plugin);

  // The form follows the record read again, except under an open script: its text is not in the form.
  const read = 'saved' in source ? source.saved : null;
  const [lastRead, setLastRead] = useState(read);
  if (read !== lastRead && !scriptOpen) {
    setLastRead(read);
    if (read !== null) dispatch({ type: 'reread', record: read });
  }

  const changed = view.changed.length > 0;
  const saving = view.status === 'saving';
  const record = saved;
  const errors: AgentFieldErrors = { ...checked, ...fieldErrorOf(state.error) };
  const formError = formErrorOf(state.error);

  // UXRD, focus order: the page's title once the editor is on screen; a new system record — its field "Name"
  // (deep-agents UXRD, Accessibility).
  const newSystem = system && saved === null;
  const focusName = useRef(newSystem);
  useEffect(() => {
    if (focusName.current)
      formRef.current?.querySelector<HTMLElement>('[id$="-name"]')?.focus();
    else focusShellTarget('page-title', logger);
  }, [logger]);

  // A record just created opens "Saved".
  const createdShown = useRef(false);
  useEffect(() => {
    if (createdShown.current || !created || !('saved' in source)) return;
    createdShown.current = true;
    dispatch({ type: 'saved', record: source.saved });
  }, [created, source, dispatch]);

  // The unsaved changes and an open script are held under the saved name («» for a new record).
  const heldName = saved === null ? '' : builtinName(saved, locale);
  useHeldRecord((changed || scriptOpen) && !gone, heldName);

  // Runs after the commit that shows the errors (and unfolds "More"), so the field can take focus.
  useEffect(() => {
    if (errorsShown === 0) return;
    formRef.current
      ?.querySelector<HTMLElement>('[aria-invalid="true"]')
      ?.focus();
  }, [errorsShown]);

  // UXRD: after "Save" the focus goes to the button that took its place.
  useEffect(() => {
    if (view.status === 'saved') nextStepRef.current?.focus();
  }, [view.status]);

  if (gone) return <ThreadNotice variant="library-not-found" />;

  const input = (next: EditorDefinition, field: AgentField | null): void => {
    dispatch({ type: 'input', values: next });
    if (field === null) return;
    // The check's error at the edited field goes; a server's stays until the next save (use-record-form).
    setChecked((current) => {
      const next = { ...current };
      delete next[field];
      // A removed part shifts the blocks after it: no part's error stays at another part.
      return field === 'parts'
        ? Object.fromEntries(
            Object.entries(next).filter(([key]) => !key.startsWith('parts.')),
          )
        : next;
    });
  };

  /** One `POST` or `PUT` with `version`; the outcome goes to the form, the conflict to MC-10. */
  async function send(
    definition: EditorDefinition,
    version: number | null,
  ): Promise<void> {
    try {
      if (saved === null) {
        const record = editorRecordOf(
          await recordAction(
            {
              recordId: null,
              kind: definition.kind,
              action: 'create',
              version: null,
            },
            // The library creates the owner's record; the panel a system record without an owner (deep-agents DA-14).
            () => client.create(definition),
          ),
        );
        dispatch({ type: 'saved', record });
        void libraryIndex.refresh();
        const nextPage = system
          ? adminRecordPath('library', record.id)
          : recordPath(record.id);
        if (!system)
          toast.success(tLibrary('editor.created', { kind: record.kind }));
        followUp(() => {
          // The new page's editor takes what it shows: "Saved", or MC-18's notice of a company record.
          createdHandoff.put(nextPage);
          // The form is saved: nothing is held, and the new address takes the leave guard's spare entry at once.
          leaveGuard.release(SCREEN_EDIT);
          replaceAddress(nextPage);
        });
        return;
      }
      const result = editorRecordOf(
        await recordAction(
          {
            recordId: saved.id,
            kind: definition.kind,
            action: 'save',
            version,
            readSaved: () => client.get(saved.id),
          },
          () =>
            client.save(saved.id, {
              ...definition,
              version: version ?? saved.version,
            }),
        ),
      );
      dispatch({ type: 'saved', record: result });
      void libraryIndex.refresh();
      announcer.getState().announce('announce.saved');
    } catch (cause) {
      // `recordAction` has logged the refusal.
      if (cause instanceof RecordConflictError) {
        setConflictError(cause);
        dispatch({
          type: 'conflict',
          saved: cause.saved?.kind === definition.kind ? cause.saved : null,
        });
        return;
      }
      const text = describeLibraryError(t, cause, {
        where: 'editor',
        admin: system,
        kind: definition.kind,
        name: definition.name,
        model:
          definition.kind === 'agent'
            ? (definition.content.model ?? undefined)
            : undefined,
        ...refusedServer(definition, choices.servers),
      });
      if (text.place.at === 'screen') {
        setGone(true);
        return;
      }
      dispatch({ type: 'failed', error: text });
      setErrorsShown((count) => count + 1);
    }
  }

  /** The checks before sending: a field error stops the save and takes the focus. */
  const passes = (): boolean => {
    const found =
      values.kind === 'agent' ? validateAgent(values) : validateSkill(values);
    setChecked(found);
    if (Object.keys(found).length === 0) return true;
    setErrorsShown((count) => count + 1);
    return false;
  };

  /** "Save" / "Create", Ctrl+S; in a conflict — "Save my changes". */
  const save = (): void => {
    if (saving || scriptOpen || !changed) return;
    if (view.status === 'conflict') {
      saveMine();
      return;
    }
    if (!passes()) return;
    dispatch({ type: 'save' });
    void send(values, view.version);
  };

  /** Saves the typed values over the version saved elsewhere, as its next version (Flow 1). */
  const saveMine = (): void => {
    if (saving || scriptOpen || !passes()) return;
    const version = view.conflict?.saved?.version ?? view.version;
    dispatch({ type: 'saveMine' });
    void send(values, version);
  };

  const withRestore = (): void => {
    toast(tLibrary('editor.discarded'), {
      action: {
        label: tLibrary('editor.restore'),
        onClick: () => dispatch({ type: 'restore' }),
      },
    });
  };

  const discard = (): void => {
    dispatch({ type: 'discard' });
    setChecked({});
    withRestore();
  };

  const takeSaved = (): void => {
    dispatch({ type: 'takeSaved' });
    setChecked({});
    withRestore();
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    save();
  };

  // Ctrl+S / Cmd+S while the focus is inside the form, not a shortcut of the shell.
  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>): void => {
    if (isSaveShortcut(event)) {
      event.preventDefault();
      save();
    }
  };

  /** A way out of the editor: unsaved changes are asked about first. */
  const leave = (address: string): void =>
    leaveTo({ platform, leaveGuard, address });

  const title =
    record === null
      ? tLibrary(system ? 'editor.systemNewTitle' : 'editor.newTitle', {
          kind: values.kind,
        })
      : builtinName(record, locale);
  // The panel offers no "Use in chat" and no owner's launch hint (record-editor.md, the system variant); a plugin's
  // record leads back to its plugin instead.
  const usable =
    !system && plugin === null && record !== null && canUseInChat(record);
  const conflictText =
    view.conflict === null || conflictError === null
      ? null
      : describeLibraryError(t, conflictError, {
          where: 'editor',
          admin: system,
          changedFields: view.conflict.fields.map((field) =>
            changedFieldLabel(tLibrary, field),
          ),
        }).text;

  return (
    <>
      <PageHeader
        title={title}
        area={system ? titles.panel : undefined}
        parents={
          system
            ? [titles.parent('library')]
            : [
                { title: tLibrary('screen.title'), href: LIBRARY_PATH },
                // KD-8: "Library / {plugin} / {name}".
                ...(plugin === null
                  ? []
                  : [{ title: plugin.name, href: recordPath(plugin.id) }]),
              ]
        }
      >
        {record !== null && (
          <EditorHeaderActions
            mode={mode}
            record={record}
            changed={changed}
            copyPending={copy.pending}
            copyErrorId={copy.error === null ? undefined : copyErrorId}
            onCopy={() => copy.copy(record)}
            onShared={(audience) => dispatch({ type: 'shared', audience })}
          />
        )}
      </PageHeader>
      {copy.dialog}
      <form
        ref={formRef}
        id={formId}
        noValidate
        onSubmit={submit}
        onKeyDown={onKeyDown}
        // The panel's compact density: 16 px between sections (foundations, Spacing & Density).
        className={cn('flex flex-col', system ? 'gap-4' : 'gap-5')}
      >
        {record !== null && (
          <div className="flex flex-col gap-1">
            <RecordLabel variant="under" summary={record} showSource={false} />
            {plugin !== null && (
              // MC-23 in place of the launch hint.
              <p className="text-muted-foreground text-body">
                {tLibrary('editor.pluginHint', { plugin: plugin.name })}
              </p>
            )}
            {usable && record.kind !== 'skill' && (
              // MC-6 under the header of one's own saved record; a skill has its own hint below.
              <p className="text-muted-foreground text-body">
                {tLibrary('editor.launchHint', { kind: record.kind })}
              </p>
            )}
            {!system && plugin === null && record.kind === 'skill' && (
              // plugins MC-5: how the saved skill reaches the agents, by its saved auto-invocation.
              <p className="text-muted-foreground text-body">
                {tLibrary(
                  record.offerInChat
                    ? 'editor.skillHintOn'
                    : 'editor.skillHintOff',
                )}
              </p>
            )}
            {copy.error !== null && (
              <p
                id={copyErrorId}
                role="alert"
                className="text-destructive text-caption"
              >
                {copy.error}
              </p>
            )}
          </div>
        )}
        {newSystem && (
          // deep-agents MC-29: who sees a new system record and who changes it.
          <FormNote>{tLibrary('editor.systemNewHint')}</FormNote>
        )}
        {/* A disabled fieldset disables every native field inside while the save runs. */}
        <fieldset disabled={saving} className="contents">
          {/* A record never changes its kind: the base and the values are of one kind (KD-5). */}
          {values.kind === 'agent' && base.kind === 'agent' ? (
            <AgentFields
              mode={mode}
              recordId={saved?.id ?? null}
              base={base}
              values={values}
              onChange={input}
              errors={errors}
              choices={choices}
              candidates={candidates}
            />
          ) : values.kind === 'skill' ? (
            <SkillFields
              values={values}
              onChange={input}
              onScriptOpen={setScriptOpen}
              errors={errors}
            />
          ) : null}
        </fieldset>
        {conflictText !== null && (
          <ConflictBlock
            text={conflictText}
            canTakeSaved={view.conflict?.saved != null}
            scriptOpen={scriptOpen}
            onSaveMine={saveMine}
            onTakeSaved={takeSaved}
          />
        )}
        {formError !== null && <FormError>{formError}</FormError>}
        <PageFooter>
          <SavePanel
            form={formId}
            status={view.status}
            isNew={saved === null}
            scriptOpen={scriptOpen}
            nextStep={
              plugin !== null
                ? {
                    label: tLibrary('editor.toPlugin', { plugin: plugin.name }),
                    run: () => leave(recordPath(plugin.id)),
                  }
                : usable
                  ? {
                      label: tLibrary('row.useInChat'),
                      run: () =>
                        inChat({
                          record: {
                            id: record.id,
                            kind: record.kind,
                            name: record.name,
                          },
                        }),
                    }
                  : null
            }
            onDiscard={discard}
            // deep-agents DA-14: a new system record leaves back to the tab "System".
            onCancel={
              newSystem ? () => leave(adminLibraryTabPath('system')) : undefined
            }
            nextStepRef={nextStepRef}
          />
        </PageFooter>
      </form>
    </>
  );
}

/** The editor saves only agents and skills: a route that answers with a deep agent, a plugin or an app breaks the contract. */
function editorRecordOf(record: RecordDetail): EditorRecord {
  if (
    record.kind === 'deep_agent' ||
    record.kind === 'plugin' ||
    record.kind === 'app'
  )
    throw new Error(
      `library: the editor got a ${record.kind} record ${record.id}`,
    );
  return record;
}
