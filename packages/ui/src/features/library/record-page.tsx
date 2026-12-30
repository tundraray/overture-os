'use client';

import { Button, buttonVariants } from '../../button';
import { builtinDescription, builtinName } from '../../builtin-name';
import { type Resource } from '../../use-resource';
import { isNotFound } from '../../admin-errors';
import { focusShellTarget } from '../../focus';
import { PageContainer } from '../../page-container';
import { LINK_CLASS } from '../../markdown-classes';
import { ShellLink } from '../../shell-link';
import { useShellServices } from '../../lib/shell/shell-services';
import {
  recipientNote,
  type EditorRecord,
  type ShownRecord,
} from './record-rules';
import { RecordLabel } from './record-label';
import { useRecordInChat } from './use-in-chat';
import { useAdminRight } from '../../lib/shell/use-admin-right';
import { PageHeader } from '../../page-header';
import { ThreadNotice } from '../../thread-notice';
import { DefinitionRow } from '../../agent-definition-view';
import { DefinitionView } from './definition-view';
import { RecordSkeleton } from './record-skeleton';
import { useCopyRecord } from './copy-record';
import { BLANK_SKILL, blankAgent } from './agent-fields';
import { AgentScripts } from './agent-script';
import { PluginPage } from './plugin-page';
import { RecordEditor, useCreatedHandoff } from './record-editor';
import { useEffect, useId, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useLocale, useTranslations } from 'use-intl';
import { useStore } from 'zustand';
import {
  LanguageSchema,
  type LibraryChoices,
  type MyModels,
  type RecordDetail,
  type RecordKind,
  type RecordSummary,
} from '@overture-os/contracts';
import { useResource } from '../../use-resource';
import { useLogger } from '../../app-platform';
import { useReadErrors } from '../../read-errors';
import { useReloadOnReconnect } from '../../lib/shell/use-reload-on-reconnect';
import { useLibraryListRead } from './use-library-list-read';
import {
  formatModel,
  type FormKind,
  type ModelNames,
  adminRecordPath,
  libraryPath,
  newRecordPath,
  recordPath,
  canUseInChat,
  cliExecutorOfRecord,
  models as readModels,
  libraryApi,
} from '@overture-os/client';
import { DeepAgentCard, type DeepAgentRecord } from './deep-agent-card';

export type RecordPageProps = { id: string };

/**
 * The record page `/library/<id>` (UXRD Screen 2). The record is read on every entry (read-on-open), the
 * library list too, for "Can start" and the launch hint. Any 404 — a foreign personal, closed,
 * deleted or missing record — is the one screen RV-02, which names nothing of the record (ADR-0016).
 */
export function RecordPage({ id }: RecordPageProps) {
  const record = useResource(
    () => libraryApi.get(id),
    id,
    'library',
    useReadErrors(),
  );
  useReloadOnReconnect(record, { edited: true });
  const created = useCreatedHandoff(recordPath(id));
  useLibraryListRead();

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
  const created = useCreatedHandoff(newRecordPath(kind));
  useLibraryListRead();

  return (
    <PageContainer variant="narrow">
      <EditorPage start={{ blank: kind }} created={created} />
    </PageContainer>
  );
}

/** The viewer's systems and default model, read on open. */
function useChoices(): Resource<LibraryChoices> {
  const choices = useResource(
    libraryApi.choices,
    'choices',
    'library',
    useReadErrors(),
  );
  useReloadOnReconnect(choices);
  return choices;
}

/** The viewer's models, read on open. */
function useMyModels(): Resource<MyModels> {
  const models = useResource(readModels, 'models', 'library', useReadErrors());
  useReloadOnReconnect(models);
  return models;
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
  const choices = useChoices();
  const models = useMyModels();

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
  const models = useMyModels();
  const choices = useChoices();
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
  const tCli = useTranslations('chat.cli');
  const t = useTranslations('library');
  const locale = LanguageSchema.parse(useLocale());
  const logger = useLogger();
  const copy = useCopyRecord();
  const errorId = useId();
  const reasonId = useId();
  const name = builtinName(record, locale);
  const usable = canUseInChat(record);
  const { use, unavailable } = useRecordInChat(record, name);
  const isCli = cliExecutorOfRecord(record) !== null;
  const recipient = recipientNote(record);
  const missingModel = record.missingRights.find(
    (right) => right.subagent === null && right.model !== null,
  )?.model;
  const models = useMyModels();
  const choices = useChoices();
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
    focusShellTarget('page-title', logger);
  }, [record.id, logger]);

  return (
    <>
      <PageHeader
        title={name}
        parents={[{ title: t('screen.title'), href: libraryPath() }]}
      >
        {usable && (
          <Button
            size="sm"
            disabled={unavailable !== null}
            focusableWhenDisabled
            aria-describedby={unavailable === null ? undefined : reasonId}
            onClick={use}
          >
            {t('row.useInChat')}
          </Button>
        )}
        {!isCli && (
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
        )}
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
        {unavailable !== null && (
          <Hint>
            <span id={reasonId}>{unavailable.reason}</span>{' '}
            {unavailable.fixable && record.plugin !== null && (
              <ShellLink
                href={recordPath(record.plugin.id)}
                className={LINK_CLASS}
              >
                {tCli('howToFix', { cli: name })}
              </ShellLink>
            )}
          </Hint>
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
      {isCli ? (
        // The model, the steps and the tools are the program's own.
        <dl className="@container">
          <DefinitionRow label={t('fields.description')}>
            {builtinDescription(record, locale)}
          </DefinitionRow>
        </dl>
      ) : (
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
      )}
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
