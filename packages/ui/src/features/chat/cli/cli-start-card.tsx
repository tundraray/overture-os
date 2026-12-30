'use client';

import { useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import { CircleXIcon } from 'lucide-react';
import {
  AGENTS_CLI_START_CONFIRMATION,
  type CliStart,
  type CliStartEdit,
  type DecisionRequest,
  type FileSummary,
  type PlaceFolder,
  type PreparedPlace,
} from '@overture-os/contracts';
import { attachmentsOf, cliNameOf } from '@overture-os/client';
import { useAppPlatform } from '../../../app-platform';
import { ApprovalButton, ElsewhereReason } from '../../../approval-card';
import {
  ErrorLine,
  useCardEdit,
  useDecisionSend,
  WaitingCard,
  type WaitingCardProps,
} from '../../../card-parts';
import { Checkbox } from '../../../checkbox';
import { useCliUnavailable } from '../../../cli-readiness';
import { FileName } from '../../../conversation-file';
import { FolderPath, FolderRow } from '../../../folder-row';
import { formatFileSize } from '../../../formats';
import { Textarea } from '../../../textarea';
import { useResource } from '../../../use-resource';
import { cn } from '../../../utils';
import type { ErrorsTranslator } from '../../../translators';
import { useCardProject } from '../cards/launch-context';
import { useFeedSelector } from '../feed/feed-context';

type Refusal = Exclude<PreparedPlace, { status: 'ready' }>;

const REJECT: DecisionRequest = { approve: false };

/** What the main agent hands to a CLI: the folder, the task and the files, checked and corrected before the start. */
export function CliStartCard(props: WaitingCardProps) {
  const { confirmation } = props;
  return confirmation.kind === AGENTS_CLI_START_CONFIRMATION ? (
    <StartCard {...props} start={confirmation.content} />
  ) : null;
}

/**
 * The folder the CLI starts in, `undefined` until it is read: the project's own, which the card does not change, or the
 * one chosen on the card.
 */
function useStartFolder() {
  const { projectsOnComputer } = useAppPlatform();
  const projectId = useCardProject();
  const [chosen, choose] = useState<string | null>(null);
  const ofProject = useResource(
    async () =>
      projectId === null || projectsOnComputer === undefined
        ? null
        : (await projectsOnComputer.read(projectId)).folder,
    projectId ?? '',
    'project folder',
  ).data;
  const source: PlaceFolder | null =
    projectId !== null
      ? { projectId }
      : chosen === null
        ? null
        : { folder: chosen };
  return {
    inProject: projectId !== null,
    folder: projectId === null ? chosen : ofProject,
    source,
    choose,
  };
}

function StartCard({
  confirmation,
  onDecide,
  start: { executor, task, files: named, placeId },
}: WaitingCardProps & { start: CliStart }) {
  const t = useTranslations('agents.cli');
  const tCli = useTranslations('chat.cli');
  const tDecision = useTranslations('agents.decision');
  const tFailure = useTranslations('errors');
  const { cliOnComputer, logger } = useAppPlatform();
  const id = useId();
  const cli = cliNameOf(executor);
  const elsewhere = confirmation.otherDesktop === true;

  const view = useFeedSelector((state) => state.view, null);
  const attachments = attachmentsOf(view, confirmation.agentId, named);
  const [checked, setChecked] = useState<ReadonlySet<string>>(
    () => new Set(named.map((file) => file.id)),
  );
  const given = attachments.filter((file) => checked.has(file.id));
  const { inProject, folder, source, choose } = useStartFolder();
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const unavailable = useCliUnavailable()(executor);
  const [emptyTask, setEmptyTask] = useState(false);

  /** The folder and the files are on the computer before the server hears of the start. */
  const answer = async (decision: DecisionRequest): Promise<void> => {
    if (decision.approve) {
      if (cliOnComputer === undefined || source === null) return;
      setRefusal(null);
      let place: PreparedPlace;
      try {
        place = await cliOnComputer.preparePlace(placeId, source, given);
      } catch (error) {
        logger.error('CLI start not prepared', {
          placeId,
          error: String(error),
        });
        throw error;
      }
      if (place.status !== 'ready') {
        logger.info('CLI not started: its place is not ready', {
          placeId,
          status: place.status,
        });
        setRefusal(place);
        return;
      }
    }
    await onDecide(decision);
  };
  const { pressed, busy, failed, decide, clearFailure } = useDecisionSend<
    'start' | 'reject',
    DecisionRequest
  >(answer);
  const { draft, setDraft, fieldRef, editButtonRef, start, cancel, onKeyDown } =
    useCardEdit<string>({
      busy,
      onCancel: () => {
        clearFailure();
        setEmptyTask(false);
      },
    });
  const editing = draft !== null;

  const reason =
    unavailable === null
      ? folderReason({ t: tFailure, cli, folder, refusal })
      : `${cli}: ${unavailable.reason}`;
  // Nothing to fix yet: the program has not answered.
  const checking = unavailable?.fixable === false;
  // The project's folder cannot be chosen here: once it is back, the same button starts the CLI.
  const blocked =
    unavailable !== null ||
    folder === null ||
    (refusal?.status === 'folder_unavailable' && !inProject);

  const launch = (): void => {
    const text = (draft ?? task).trim();
    setEmptyTask(text === '');
    if (text === '') return;
    const args: CliStartEdit = {
      task: text,
      files: given.map((file) => file.id),
    };
    void decide('start', { approve: true, args });
  };

  const reasonId = `${id}-reason`;
  const elsewhereId = `${id}-elsewhere`;
  const taskErrorId = `${id}-task-error`;
  const title = t('startTitle', { cli });
  const buttonOf = (onClick: () => void) =>
    elsewhere
      ? {
          busy,
          unavailable: true,
          describedBy: elsewhereId,
          onClick: () => undefined,
        }
      : { busy, onClick };
  const launchButton = (
    <ApprovalButton
      label={editing ? tDecision('launchEdited') : tDecision('launch')}
      variant="default"
      pressed={pressed === 'start'}
      {...buttonOf(blocked ? () => undefined : launch)}
      {...(!elsewhere &&
        reason !== null && { unavailable: blocked, describedBy: reasonId })}
    />
  );
  return (
    <WaitingCard
      label={title}
      confirmation={confirmation}
      state={editing ? 'editing' : 'open'}
      narrow="row"
      body={
        <>
          <h3 className="text-heading font-semibold break-words">{title}</h3>
          <dl className="flex flex-col gap-2">
            {!elsewhere && (
              <Pair label={tDecision('folder')}>
                {inProject || cliOnComputer === undefined ? (
                  folder != null && (
                    <div className="flex min-w-0 text-ui">
                      <FolderPath path={folder} />
                    </div>
                  )
                ) : (
                  <FolderRow
                    folder={folder ?? null}
                    choose={cliOnComputer.chooseFolder}
                    onChosen={(next) => {
                      setRefusal(null);
                      choose(next);
                    }}
                  />
                )}
                {reason !== null && (
                  <p
                    id={reasonId}
                    role="status"
                    className={cn(
                      'flex items-start gap-1 text-caption',
                      checking ? 'text-muted-foreground' : 'text-destructive',
                    )}
                  >
                    {!checking && (
                      <CircleXIcon
                        aria-hidden
                        className="mt-px size-3.5 shrink-0"
                      />
                    )}
                    {reason}
                  </p>
                )}
              </Pair>
            )}
            <Pair label={t('task')}>
              {draft === null ? (
                <p className="text-ui break-words whitespace-pre-wrap">
                  {task}
                </p>
              ) : (
                <div onKeyDown={onKeyDown}>
                  <Textarea
                    ref={fieldRef}
                    aria-label={t('task')}
                    value={draft}
                    disabled={busy}
                    aria-invalid={emptyTask || undefined}
                    aria-describedby={emptyTask ? taskErrorId : undefined}
                    onChange={(event) => {
                      setEmptyTask(false);
                      setDraft(event.target.value);
                    }}
                    className="min-h-0 text-ui"
                  />
                  {emptyTask && (
                    <p
                      id={taskErrorId}
                      className="text-destructive text-caption font-medium"
                    >
                      {t('emptyTask')}
                    </p>
                  )}
                </div>
              )}
            </Pair>
            {attachments.length > 0 && (
              <Pair label={t('attachments')}>
                <Attachments
                  files={attachments}
                  checked={checked}
                  disabled={busy || elsewhere}
                  onCheck={(next) => {
                    setRefusal(null);
                    setChecked(next);
                  }}
                />
              </Pair>
            )}
          </dl>
          <div className="text-muted-foreground flex flex-col gap-1 text-caption">
            <p>{t('startGets', { cli })}</p>
            <p>{tCli('warning')}</p>
            <p>{tCli('warningTrust', { cli })}</p>
          </div>
          {refusal?.status === 'file_not_saved' && (
            <ErrorLine>
              {t('startFileNotSaved', {
                cli,
                file: refusal.file,
                reason: refusal.reason,
              })}
            </ErrorLine>
          )}
          {failed && <ErrorLine>{tDecision('sendFailed')}</ErrorLine>}
        </>
      }
      actions={
        <>
          {launchButton}
          {editing ? (
            <ApprovalButton
              label={tDecision('cancelEdit')}
              variant="outline"
              pressed={false}
              busy={busy}
              onClick={cancel}
            />
          ) : (
            <>
              <ApprovalButton
                label={tDecision('edit')}
                variant="outline"
                pressed={false}
                buttonRef={(element) => {
                  editButtonRef.current = element;
                }}
                {...buttonOf(() => {
                  clearFailure();
                  start(task);
                })}
              />
              <ApprovalButton
                label={t('decline')}
                variant="ghost"
                pressed={pressed === 'reject'}
                {...buttonOf(() => void decide('reject', REJECT))}
              />
            </>
          )}
          {elsewhere && <ElsewhereReason id={elsewhereId} />}
        </>
      }
    />
  );
}

/** Why the CLI has no folder to start in; null — it has one, as far as is known before the start. */
function folderReason({
  t,
  cli,
  folder,
  refusal,
}: {
  t: ErrorsTranslator;
  cli: string;
  folder: string | null | undefined;
  refusal: Refusal | null;
}): string | null {
  if (folder === null || refusal?.status === 'folder_not_chosen')
    return t('cliFailure.folder_not_chosen', { cli });
  if (refusal?.status !== 'folder_unavailable') return null;
  return folder === undefined
    ? t('cliFailure.folder_unavailable')
    : t('cliFailure.folderAt', { path: folder });
}

function Pair({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-muted-foreground text-caption font-medium">
        {label}
      </dt>
      <dd className="text-foreground min-w-0">{children}</dd>
    </div>
  );
}

/** The files the CLI may get: only the checked ones go with the task. */
function Attachments({
  files,
  checked,
  disabled,
  onCheck,
}: {
  files: readonly FileSummary[];
  checked: ReadonlySet<string>;
  disabled: boolean;
  onCheck: (checked: ReadonlySet<string>) => void;
}) {
  const tFormats = useTranslations('formats');
  const check = (fileId: string, on: boolean): void => {
    const next = new Set(checked);
    if (on) next.add(fileId);
    else next.delete(fileId);
    onCheck(next);
  };
  return (
    <ul className="flex flex-col">
      {files.map((file) => (
        <li key={file.id}>
          <label className="flex min-h-7 min-w-0 items-center gap-2 touch:min-h-10">
            <Checkbox
              checked={checked.has(file.id)}
              disabled={disabled}
              onCheckedChange={(on) => check(file.id, on)}
            />
            <FileName name={file.name} />
            <span className="text-muted-foreground shrink-0 text-caption">
              {formatFileSize(tFormats, file.size)}
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}
