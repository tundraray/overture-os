'use client';

import {
  type EditorMode,
  type ModelNames,
  LIBRARY_PATH,
  memoryPath,
  recordPath,
  libraryClientOf,
} from '@overture-os/client';
import { Button } from '../../button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../dialog';
import { builtinName } from '../../builtin-name';
import { focusShellTarget } from '../../focus';
import { useShellServices } from '../../lib/shell/shell-services';
import { describeLibraryError } from './library-errors';
import { RecordLabel } from './record-label';
import { useAdminTitles } from '../../lib/shell/use-admin-titles';
import { PageHeader } from '../../page-header';
import { DefinitionView } from './definition-view';
import { useLogger } from '../../app-platform';
import { useRecordAction } from './record-action';
import { useCopyRecord } from './copy-record';
import { AgentsField, useFieldCandidates } from './agent-fields';
import { AgentScripts } from './agent-script';
import { EditorHeaderActions } from './editor-header';
import { useHeldRecord } from './use-held-record';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useLocale, useTranslations } from 'use-intl';
import { toast } from 'sonner';
import {
  type DeepAgentBodyContent,
  pinnedRecordIds,
  type RecordDetail,
  LanguageSchema,
} from '@overture-os/contracts';

export type DeepAgentRecord = Extract<RecordDetail, { kind: 'deep_agent' }>;

export type DeepAgentCardProps = {
  /** `user` — the owner in the library; `system` — the administrator on a company deep agent in the panel. */
  mode: EditorMode;
  record: DeepAgentRecord;
  /** The viewer's models and default chat model; the panel has none, and models are named by their ids there (as AL-03). */
  modelNames?: ModelNames;
};

/**
 * DA-13 the record card (deep-agents UXRD): a deep agent its viewer may change, read-only — no fields and no
 * "Save"; the chat changes it ("Refine in chat"). The header is the editor's (`EditorHeaderActions`), the
 * definition is `DefinitionView` in its on-a-page variant, and "Self-learning" and the scripts (self-learning KD-5) save at
 * once: the whole record by the same `PUT` with the content changed and the version shown (deep-agents design-agent-types.md, C3 web). Text written by
 * other people is rendered as text only.
 */
export function DeepAgentCard({
  mode,
  record: opened,
  modelNames,
}: DeepAgentCardProps) {
  const recordAction = useRecordAction();
  const logger = useLogger();
  const system = mode === 'system';
  const client = libraryClientOf(mode);
  const { libraryIndex, slots } = useShellServices();
  const { SelfLearningField, TrainingBlock } = slots;
  const t = useTranslations('library');
  const locale = LanguageSchema.parse(useLocale());
  const titles = useAdminTitles();
  const copy = useCopyRecord();
  const copyErrorId = useId();
  const [record, setRecord] = useState(opened);
  const [lastRead, setLastRead] = useState(opened);
  const [scriptOpen, setScriptOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  useHeldRecord(scriptOpen, builtinName(record, locale));
  // A plugin's deep agent its lead or an administrator changes (plugins UXRD PE-01).
  const plugin = record.plugin;

  // The card follows a record read again, but not under an open script, list of skills or confirmation of a script's
  // deletion, nor back to an older version.
  if (opened !== lastRead && !scriptOpen && !skillsOpen && !deleteOpen) {
    setLastRead(opened);
    if (opened.version >= record.version) setRecord(opened);
  }

  // UXRD, focus order: once the card is on screen, focus lands on its title.
  useEffect(() => {
    focusShellTarget('page-title', logger);
  }, [record.id, logger]);

  async function saveContent(
    change: Partial<DeepAgentBodyContent>,
  ): Promise<void> {
    const { id, name, description, kind, content, version } = record;
    const saved = await recordAction(
      { recordId: id, kind, action: 'save', version },
      () =>
        client.save(id, {
          name,
          description,
          kind,
          content: {
            ...content,
            skills: pinnedRecordIds(content.skills),
            ...change,
          },
          version,
        }),
    );
    show(saved);
    void libraryIndex.refresh();
  }

  function show(answer: RecordDetail): void {
    if (answer.kind !== 'deep_agent')
      throw new Error(
        `library: the deep agent ${answer.id} came back as a ${answer.kind}`,
      );
    setRecord(answer);
  }

  return (
    <>
      <PageHeader
        title={builtinName(record, locale)}
        area={system ? titles.panel : undefined}
        parents={
          system
            ? [titles.parent('library')]
            : [
                { title: t('screen.title'), href: LIBRARY_PATH },
                // KD-8: "Library / {plugin} / {name}".
                ...(plugin === null
                  ? []
                  : [{ title: plugin.name, href: recordPath(plugin.id) }]),
              ]
        }
      >
        <EditorHeaderActions
          mode={mode}
          record={record}
          changed={false}
          copyPending={copy.pending}
          copyErrorId={copy.error === null ? undefined : copyErrorId}
          onCopy={() => copy.copy(record)}
          onShared={(audience) =>
            setRecord((current) => ({ ...current, audience }))
          }
        />
      </PageHeader>
      {copy.dialog}
      <div className="flex flex-col gap-1">
        <RecordLabel variant="under" summary={record} showSource={false} />
        {!system && (
          // MC-23 on a plugin's deep agent: the chat does not change it (AC-10.6).
          <p className="text-muted-foreground text-body">
            {plugin === null
              ? t('card.refineHint')
              : t('editor.pluginHint', { plugin: plugin.name })}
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
      {/* A default agent never learns (self-learning KD-4): no switch. */}
      {record.builtinKey === null && (
        <>
          <SelfLearningField
            checked={record.content.selfLearning}
            onSave={(selfLearning) => saveContent({ selfLearning })}
            // The panel's header has its own entry to the memory (`MemoryButton`).
            memoryHref={system ? null : memoryPath(record.id)}
          />
          <TrainingBlock
            id={record.id}
            name={record.name}
            selfLearning={record.content.selfLearning}
          />
        </>
      )}
      <DefinitionView
        definition={record}
        missingRights={record.missingRights}
        variant="page"
        recordHref={recordPath}
        modelNames={modelNames}
        connectedSkills={record.connectedSkills}
        skillsAction={
          <SkillsDialog
            record={record}
            system={system}
            open={skillsOpen}
            onOpenChange={setSkillsOpen}
            onSave={(skills) => saveContent({ skills })}
          />
        }
      />
      <AgentScripts
        scripts={record.content.scripts}
        edit={{
          subagents: record.content.subagents.map((subagent) => subagent.name),
          onSave: (scripts) => saveContent({ scripts }),
          onReread: async () => show(await client.get(record.id)),
          onFormOpen: setScriptOpen,
          onDeleteOpen: setDeleteOpen,
        }}
      />
    </>
  );
}

/**
 * SP-02 (agent-guidance UXRD, MC-14, MC-16): "Edit" under the row "Skills" opens "Skills of “{name}”" with the
 * field "Skills"; "Save" saves the list through the card's `saveContent`, closes the window and says so. The
 * field itself keeps the limit (skill-picker.md); a refusal stays at the field.
 */
function SkillsDialog({
  record,
  system,
  open,
  onOpenChange,
  onSave,
}: {
  record: DeepAgentRecord;
  system: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (skills: string[]) => Promise<void>;
}) {
  const t = useTranslations('library');
  const tErrors = useTranslations('errors');
  const tCommon = useTranslations('common');
  const locale = LanguageSchema.parse(useLocale());
  const id = useId();
  const candidates = useFieldCandidates(record.plugin);
  const [skills, setSkills] = useState<string[]>(
    pinnedRecordIds(record.content.skills),
  );
  const [error, setError] = useState<ReactNode>(undefined);
  const [saving, setSaving] = useState(false);

  const start = (next: boolean): void => {
    if (saving) return;
    if (next) {
      setSkills(pinnedRecordIds(record.content.skills));
      setError(undefined);
    }
    onOpenChange(next);
  };

  async function save(): Promise<void> {
    if (saving) return;
    setSaving(true);
    try {
      await onSave(skills);
      onOpenChange(false);
      toast.success(t('skillFields.saved'));
    } catch (cause) {
      // `recordAction` has logged the refusal.
      setError(
        describeLibraryError(tErrors, cause, {
          where: 'editor',
          admin: system,
          kind: record.kind,
          name: record.name,
        }).text,
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={start}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-fit"
        onClick={() => start(true)}
      >
        {t('skillFields.change')}
      </Button>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>
            {t('skillFields.dialogTitle', {
              name: builtinName(record, locale),
            })}
          </DialogTitle>
        </DialogHeader>
        <fieldset disabled={saving} className="contents">
          <AgentsField
            id={`${id}-skills`}
            kind="skill"
            recordId={record.id}
            candidates={candidates}
            chosen={skills}
            error={error}
            onChange={(next) => {
              setSkills(next);
              setError(undefined);
            }}
          />
        </fieldset>
        <DialogFooter>
          <DialogClose
            render={<Button type="button" variant="outline" size="sm" />}
            disabled={saving}
          >
            {tCommon('cancel')}
          </DialogClose>
          <Button
            type="button"
            size="sm"
            aria-busy={saving || undefined}
            onClick={() => void save()}
          >
            {saving && <LoaderCircle aria-hidden className="animate-spin" />}
            {t('card.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
