'use client';

import { CircleXIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';
import type { CliChoice, CliExecutor } from '@overture-os/contracts';
import {
  cliNameOf,
  cliOf,
  NEW_THREAD_TARGET,
  recordPath,
  type CliChip,
  type SeedTarget,
} from '@overture-os/client';
import { useAppPlatform, type CliOnComputer } from '../../../app-platform';
import { FILE_LINE_CLASS } from '../../../attachment-row';
import type { CliUnavailable } from '../../../composer-records';
import { LINK_CLASS } from '../../../markdown-classes';
import { ShellLink } from '../../../shell-link';
import { useLiveRecord } from '../../library/record-label';
import { CliModelMenu } from '../../../cli-model-menu';
import { CliMeter } from '../../../conversation-meter';
import { FolderPath, FolderRow } from '../../../folder-row';
import { useResource } from '../../../use-resource';
import { useShellServices } from '../../../lib/shell/shell-services';
import { useFeedSelector } from '../feed/feed-context';
import { useCliReadiness, useCliUnavailable } from '../../../cli-readiness';
import { isFolderError } from './cli-place';

const AS_SET: CliChoice = { model: null, effort: null };

/** The model of a CLI and the conversation's cost, in the right group of the field's row. */
export function CliPicker({
  executor,
  target,
}: {
  executor: CliExecutor;
  target: SeedTarget;
}) {
  const { composerSeed } = useShellServices();
  const { state } = useCliReadiness(executor);
  const cli = useFeedSelector(({ view }) => cliOf(view), null);
  const chosen = useStore(composerSeed, ({ cliChoices }) =>
    cliChoices.get(target),
  );
  return (
    <>
      {cli !== null && <CliMeter cli={cli} />}
      <CliModelMenu
        cli={cliNameOf(executor)}
        models={state.status === 'ready' ? state.models : []}
        value={chosen ?? cli ?? AS_SET}
        onChoose={(choice) => composerSeed.chooseCli(target, choice)}
      />
    </>
  );
}

/** Why the chosen CLI cannot start a new chat here; null — it can, or none is chosen. */
export function useCliBlocked(executor: CliExecutor | undefined) {
  const unavailable = useCliUnavailable();
  return executor === undefined ? null : unavailable(executor);
}

/** The chosen CLI cannot start here: the reason, and the way to its plugin's page, which tells what to do. */
export function CliBlocked({
  chip,
  unavailable: { reason, fixable },
}: {
  chip: CliChip;
  unavailable: CliUnavailable;
}) {
  const t = useTranslations('chat.cli');
  const plugin = useLiveRecord(chip.id)?.plugin;
  return (
    <p role="status" className={FILE_LINE_CLASS}>
      {chip.name}: {reason}{' '}
      {fixable && plugin != null && (
        <ShellLink href={recordPath(plugin.id)} className={LINK_CLASS}>
          {t('howToFix', { cli: chip.name })}
        </ShellLink>
      )}
    </p>
  );
}

/** Under the field of a new chat with a CLI: the folder it will work in and what leaves the computer. */
export function CliStart({
  executor,
  target,
}: {
  executor: CliExecutor;
  target: SeedTarget;
}) {
  const t = useTranslations('chat.cli');
  const { cliOnComputer } = useAppPlatform();
  return (
    <div className={UNDER_FIELD}>
      {/* A project's page has the project's folder in a row of its own. */}
      {target === NEW_THREAD_TARGET && cliOnComputer !== undefined && (
        <NewChatFolder executor={executor} computer={cliOnComputer} />
      )}
      <p>
        {t('warning')} {t('warningTrust', { cli: cliNameOf(executor) })}
      </p>
    </div>
  );
}

const UNDER_FIELD =
  'text-muted-foreground mt-1 flex flex-col gap-1 px-2.5 text-caption';

function NewChatFolder({
  executor,
  computer,
}: {
  executor: CliExecutor;
  computer: CliOnComputer;
}) {
  const tProjects = useTranslations('projects.folder');
  const { composerSeed, status } = useShellServices();
  const folder = useStore(
    composerSeed,
    ({ folders }) => folders.get(NEW_THREAD_TARGET) ?? null,
  );
  // The folder chosen after the refusal answers it.
  const refusal = useStore(status, ({ newThreadSendFailure: failure }) =>
    failure?.target === NEW_THREAD_TARGET &&
    isFolderError(failure.cause) &&
    failure.cause.folder === folder
      ? failure.cause
      : null,
  );
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2">
        <span>{tProjects('title')}</span>
        <FolderRow
          folder={folder}
          choose={computer.chooseFolder}
          onChosen={(next) =>
            composerSeed.chooseFolder(NEW_THREAD_TARGET, next)
          }
          className="flex-1 justify-between"
        />
      </div>
      {refusal !== null && (
        <p role="alert" className="text-destructive flex items-start gap-1">
          <CircleXIcon aria-hidden className="mt-px size-3.5 shrink-0" />
          <FolderRefusal
            cli={cliNameOf(executor)}
            folder={
              refusal.place.status === 'folder_not_chosen' ? null : folder
            }
          />
        </p>
      )}
    </>
  );
}

/** `folder` — the one that is not there; null — none is chosen. */
function FolderRefusal({
  cli,
  folder,
}: {
  cli: string;
  folder: string | null;
}) {
  const t = useTranslations('errors.cliFailure');
  return folder === null
    ? t('folder_not_chosen', { cli })
    : t('folderAt', { path: folder });
}

/** Under the field of a started conversation: its folder, on the computer that keeps it. */
export function CliFolder({ target }: { target: SeedTarget }) {
  const { cliOnComputer } = useAppPlatform();
  const placeId = useFeedSelector(({ view }) => cliOf(view)?.placeId, null);
  return cliOnComputer === undefined ? null : (
    <KeptFolder
      // The first message of a new conversation prepares its folder on the way: the view read after it asks again.
      key={placeId ?? 'starting'}
      computer={cliOnComputer}
      placeId={placeId ?? target}
    />
  );
}

function KeptFolder({
  computer,
  placeId,
}: {
  computer: CliOnComputer;
  placeId: string;
}) {
  const t = useTranslations('projects.folder');
  const folder = useResource(
    () => computer.placeOf(placeId),
    placeId,
    'chat',
  ).data;
  if (folder == null) return null;
  return (
    <div className="text-muted-foreground mt-1 flex min-w-0 flex-wrap items-center gap-x-2 px-2.5 text-caption">
      <span>{t('title')}</span>
      <FolderPath path={folder} />
    </div>
  );
}
