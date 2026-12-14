'use client';

import { useEffect, useId, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import type {
  LibraryChoices,
  MyModels,
  RecordDetail,
  RecordKind,
  RecordSummary,
} from '@overture-os/contracts';
import { useAdminRight } from '@/lib/shell/use-admin-right';
import { PageHeader } from '@/components/page-header';
import { ShellLink } from '@/components/shell-link';
import { useShellServices } from '@/lib/shell/shell-services';
import { ThreadNotice } from '@/components/thread-notice';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useResource, type Resource } from '@/hooks/use-resource';
import { accessApi } from '@/features/account/access-api';
import { isNotFound } from '@/lib/admin-errors';
import { formatModel, type ModelNames } from '@/lib/agent-format';
import { focusShellTarget } from '@/lib/focus';
import { builtinName } from '@/i18n/builtin-name';
import { libraryApi } from '@/features/library/library-api';
import {
  canUseInChat,
  recipientNote,
  type EditorRecord,
  type ShownRecord,
} from '@/features/library/record-rules';
import {
  adminRecordPath,
  libraryPath,
  newRecordPath,
  recordPath,
  type FormKind,
} from '@/lib/shell-route';
import { BLANK_SKILL, blankAgent } from './agent-fields';
import { useCopyRecord } from './copy-record';
import { AgentScripts } from './agent-script';
import { DeepAgentCard, type DeepAgentRecord } from './deep-agent-card';
import { DefinitionView } from './definition-view';
import { PluginPage } from './plugins/plugin-page';
import { RecordEditor, useCreatedHandoff } from './record-editor';
import { RecordLabel } from './record-label';
import { useInChat } from './use-in-chat';
import { PageContainer } from '@/components/page-container';

/** Rows of the definition skeleton (UXRD RV-01, Loading). */
const SKELETON_ROWS = [0, 1, 2, 3] as const;

export type RecordPageProps = { id: string };

/**
 * The record page `/library/<id>` (UXRD Screen 2). The record is read on every entry (read-on-open), the
 * library list too, for "Can start" and the launch hint. Any 404 — a foreign personal, closed,
 * deleted or missing record — is the one screen RV-02, which names nothing of the record (ADR-0016).
 */
export function RecordPage({ id }: RecordPageProps) {
  const { libraryIndex } = useShellServices();
  const record = useResource(() => libraryApi.get(id), id, 'library');
  const created = useCreatedHandoff(recordPath(id));

  useEffect(() => {
    void libraryIndex.refresh();
  }, [libraryIndex]);

  if (isNotFound(record.error))
    return <ThreadNotice variant="library-not-found" />;
  if (record.status === 'error')
    return (
      <ThreadNotice variant="library-load-error" onRetry={record.reload} />
    );
  return (
    <PageContainer variant="narrow">
      {record.data === undefined ? (
        <RecordSkeleton />
      ) : (
        <RecordBody
          record={record.data}
          reload={record.reload}
          created={created}
        />
      )}
    </PageContainer>
  );
}

function RecordBody({
  record,
  reload,
  created,
}: {
  record: RecordDetail;
  reload: () => void;
  created: boolean;
}) {
  // plugins KD-1: a plugin opens its page — to its lead and an administrator (`canEdit`) as the lead's, else to read.
  if (record.kind === 'plugin')
    return <PluginPage plugin={record} reload={reload} />;
  // An app has a page of its own; the record page does not show it.
  if (record.kind === 'app')
    return <ThreadNotice variant="library-not-found" />;
  // An own record its owner may edit, or a plugin's record its lead edits: an agent or a skill opens in the editor
  // (agent-guidance KD-5), a deep agent in its card (DA-13); company records change only in the panel (Invariant 3).
  // A plugin's record without `canEdit` is read like any record the viewer does not edit.
  if (record.canEdit && (record.mine || record.plugin !== null)) {
    if (record.kind === 'deep_agent')
      return <OwnDeepAgentPage record={record} />;
    return <EditorPage start={{ saved: record }} created={created} />;
  }
  return <RecordView record={record} />;
}

/**
 * `/library/new/agent` and `/library/new/skill`: the empty editor; the library list is read on entry for "Can
 * start" and "Skills".
 */
export function NewRecordPage({ kind }: { kind: FormKind }) {
  const { libraryIndex } = useShellServices();
  const created = useCreatedHandoff(newRecordPath(kind));

  useEffect(() => {
    void libraryIndex.refresh();
  }, [libraryIndex]);

  return (
    <PageContainer variant="narrow">
      <EditorPage start={{ blank: kind }} created={created} />
    </PageContainer>
  );
}

/**
 * The editor's data, read on open (design-web.md): the author's systems and default model
 * (`choices`) and their models. The editor waits for `choices` — a new record takes its model and "Maximum steps" from there;
 * the models fill the model field and its banner once read.
 */
function EditorPage({
  start,
  created,
}: {
  start: { saved: EditorRecord } | { blank: FormKind };
  created: boolean;
}) {
  const choices = useResource(libraryApi.choices, 'choices', 'library');
  const models = useResource(accessApi.models, 'models', 'library');

  if (choices.status === 'error')
    return (
      <ThreadNotice variant="library-load-error" onRetry={choices.reload} />
    );
  if (choices.data === undefined) return <RecordSkeleton />;
  return (
    <RecordEditor
      mode="user"
      source={
        'saved' in start
          ? start
          : {
              blank:
                start.blank === 'skill'
                  ? BLANK_SKILL
                  : blankAgent(choices.data),
            }
      }
      choices={{ ...choices.data, models: models.data?.models }}
      created={created}
    />
  );
}

/** DA-13 of one's own deep agent, with the viewer's models for the definition. */
function OwnDeepAgentPage({ record }: { record: DeepAgentRecord }) {
  const models = useResource(accessApi.models, 'models', 'library');
  const choices = useResource(libraryApi.choices, 'choices', 'library');
  return (
    <DeepAgentCard
      mode="user"
      record={record}
      modelNames={modelNamesOf(models.data, choices.data)}
    />
  );
}

/**
 * RV-01, viewing: a record the viewer sees but does not edit. Only "Use in chat" (by the web's
 * rule) and "Copy to yourself" — no "Share", "Delete" or fields (Invariant 3). A colleague's record
 * carries the recipient's note above its definition. Other users' text is rendered as text only.
 */
function RecordView({ record }: { record: ShownRecord }) {
  const { TrainingBlock } = useShellServices().slots;
  const tErrors = useTranslations('errors');
  const t = useTranslations('library');
  const locale = useLocale();
  const inChat = useInChat();
  const copy = useCopyRecord();
  const errorId = useId();
  const name = builtinName(record, locale);
  const usable = canUseInChat(record);
  const recipient = recipientNote(record);
  const missingModel = record.missingRights.find(
    (right) => right.subagent === null && right.model !== null,
  )?.model;
  const models = useResource(accessApi.models, 'models', 'library');
  const choices = useResource(libraryApi.choices, 'choices', 'library');
  const modelNames = modelNamesOf(models.data, choices.data);
  // `missingRights` names only models without a right; a model of a provider that does not work is the viewer's own.
  const ownModel = record.kind === 'skill' ? null : record.content.model;
  const brokenReason =
    ownModel === null
      ? null
      : (models.data?.models.find((row) => row.model === ownModel)
          ?.unavailableReason ?? null);
  // A company record changes only in the panel: an administrator gets the way there (RV-01).
  const inPanel = useAdminRight() === 'admin' && record.author === null;

  // UXRD, focus order: once the record is on screen, focus lands on its title.
  useEffect(() => {
    focusShellTarget('page-title');
  }, [record.id]);

  return (
    <>
      <PageHeader
        title={name}
        parents={[{ title: t('screen.title'), href: libraryPath() }]}
      >
        {usable && (
          <Button
            size="sm"

            onClick={() =>
              inChat({ record: { id: record.id, kind: record.kind, name } })
            }
          >
            {t('row.useInChat')}
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={copy.pending}
          aria-describedby={copy.error === null ? undefined : errorId}

          onClick={() => copy.copy(record)}
        >
          {copy.pending && (
            <LoaderCircle aria-hidden className="animate-spin" />
          )}
          {t('row.copy')}
        </Button>
        {inPanel && (
          <ShellLink
            href={adminRecordPath('library', record.id)}
            className={buttonVariants({
              variant: 'outline',
              size: 'sm',
            })}
          >
            {t('row.openInPanel')}
          </ShellLink>
        )}
      </PageHeader>
      {copy.dialog}
      <div className="flex flex-col gap-1">
        <RecordLabel variant="under" summary={record} />
        {/* A skill is not launched: how it reaches the chat is its own page's business (plugins MC-5). */}
        {record.kind === 'skill' ? null : usable ? (
          <Hint>
            <LaunchHint record={record} />
          </Hint>
        ) : (
          !record.mine &&
          record.author !== null &&
          !record.offerInChat && (
            <Hint>{t('recordPage.readOnly', { kind: record.kind })}</Hint>
          )
        )}
        {missingModel != null && (
          <ModelHint model={missingModel} kind={record.kind} models={models} />
        )}
        {brokenReason !== null && ownModel !== null && (
          // model-providers UXRD MC-12 with the MC-9 words.
          <Hint>
            {tErrors(`providerNotStarting.${brokenReason}`, {
              model: formatModel(ownModel, modelNames),
              kind: record.kind,
            })}
          </Hint>
        )}
        {copy.error !== null && (
          <p
            id={errorId}
            role="alert"
            className="text-destructive text-caption"
          >
            {copy.error}
          </p>
        )}
      </div>
      {record.kind === 'deep_agent' && record.builtinKey === null && (
        <TrainingBlock id={record.id} name={record.name} selfLearning={null} />
      )}
      <DefinitionView
        definition={record}
        missingRights={record.missingRights}
        variant="page"
        recipient={recipient}
        recordHref={recordPath}
        modelNames={modelNames}
        connectedSkills={
          record.kind === 'skill' ? undefined : record.connectedSkills
        }
      />
      {record.kind === 'deep_agent' && (
        <AgentScripts scripts={record.content.scripts} />
      )}
    </>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground text-body">{children}</p>;
}

/**
 * MC-6 launch hint of a record the chat may run: one's own; a colleague's, or, when the viewer has an own
 * record or several others of that kind under the same name, which one the chat will pick. Names compare
 * without case, as the server does.
 */
function LaunchHint({ record }: { record: RecordDetail }) {
  const { libraryIndex } = useShellServices();
  const records = useStore(libraryIndex, (state) => state.records);
  const t = useTranslations('library');
  if (record.mine) return <>{t('editor.launchHint', { kind: record.kind })}</>;
  const namesakes = namesakesOf(record, records);
  if (namesakes.some((other) => other.mine))
    return <>{t('recordPage.ownNamesake', { kind: record.kind })}</>;
  if (namesakes.length > 0) return <>{t('recordPage.severalNamesakes')}</>;
  return <>{t('recordPage.colleagueHint', { kind: record.kind })}</>;
}

function namesakesOf(
  record: RecordDetail,
  records: ReadonlyMap<string, RecordSummary> | null,
): RecordSummary[] {
  if (records === null) return [];
  const name = record.name.toLowerCase();
  return [...records.values()].filter(
    (other) =>
      other.id !== record.id &&
      other.kind === record.kind &&
      other.name.toLowerCase() === name,
  );
}

/** The models and default model the view has read; the default stays unknown until `choices` is read. */
function modelNamesOf(
  models: MyModels | undefined,
  choices: LibraryChoices | undefined,
): ModelNames {
  const rows = models?.models ?? [];
  return choices === undefined
    ? { models: rows }
    : { models: rows, defaultModel: choices.defaultModel };
}

/**
 * MC-6 model line: the record's model is not the viewer's. Whether the viewer has any model at all decides
 * between the two lines; until the viewer's models are read nothing is shown, and a failed read (logged by
 * `useResource`) shows the line of a copy that gets the viewer's model.
 */
function ModelHint({
  model,
  kind,
  models,
}: {
  model: string;
  kind: RecordKind;
  models: Resource<MyModels>;
}) {
  const t = useTranslations('library.recordPage');
  if (models.status === 'loading') return null;
  const none = models.data !== undefined && models.data.models.length === 0;
  return (
    <Hint>
      {t(none ? 'noModels' : 'modelMissing', {
        model: formatModel(model),
        kind,
      })}
    </Hint>
  );
}

/** RV-01 Loading: the header's actions and the definition rows as skeletons. */
export function RecordSkeleton() {
  return (
    <div aria-busy className="flex flex-col gap-4">
      <div aria-hidden className="flex flex-col gap-2">
        <Skeleton className="h-5 w-2/5" />
        <Skeleton className="h-3 w-3/5" />
      </div>
      <div aria-hidden className="flex flex-col gap-3">
        {SKELETON_ROWS.map((row) => (
          <div key={row} className="flex flex-col gap-1.5">
            <Skeleton className="h-3 w-1/5" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        ))}
      </div>
    </div>
  );
}
