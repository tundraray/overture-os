'use client';

import { CircleXIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  cliNameOf,
  cliOf,
  NEW_THREAD_TARGET,
  recordPath,
  type CliChip,
  type SeedTarget,
} from '@overture-os/client';
import type { CliChoice, CliExecutor } from '@overture-os/contracts';

import {
  CliModelMenu,
  FILE_LINE_CLASS,
  FolderPath,
  FolderRow,
} from '../../../elements';
import {
  LINK_CLASS,
  useAppPlatform,
  useResource,
  type CliOnComputer,
} from '../../../lib';
import { useShellServices } from '../../../lib/shell';
import {
  ShellLink,
  useCliReadiness,
  type CliUnavailable,
} from '../../../shared';
import { useLiveRecord } from '../../library/record-label';
import { useFeed, useFeedSelector } from '../feed/feed-context';

import { isFolderError } from './cli-place';

const AS_SET: CliChoice = { model: null, effort: null };

/** The CLI works on this computer, or the chat with it is only starting here: its model and folder are chosen here. */
const useCliHere = (): boolean =>
  useFeedSelector(({ view }) => cliOf(view)?.here ?? true, true);

/** The model of a CLI, in the right group of the field's row; nothing away from its computer. */
export function CliPicker({
  executor,
  target,
}: {
  executor: CliExecutor;
  target: SeedTarget;
}) {
  const { composerSeed } = useShellServices();
  const { state } = useCliReadiness(executor);
  const feed = useFeed();
  const cli = useFeedSelector(({ view }) => cliOf(view), null);

  const chosen = useStore(composerSeed, ({ cliChoices }) =>
    cliChoices.get(target),
  );

  const here = useCliHere();
  if (!here) return null;

  return (
    <CliModelMenu
      cli={cliNameOf(executor)}
      models={state.status === 'ready' ? state.models : []}
      value={chosen ?? cli ?? AS_SET}
      onChoose={(choice) => {
        // Before its first message the choice waits in the field; the store has logged a refusal.
        if (cli === null || feed === null) {
          composerSeed.chooseCli(target, choice);
        } else {
          void feed.chooseCli(choice).catch(() => undefined);
        }
      }}
    />
  );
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

/** Under the field of a new chat with a CLI: the folder it will work in. A project's page has the project's folder in a row of its own. */
export function CliStart({
  executor,
  target,
}: {
  executor: CliExecutor;
  target: SeedTarget;
}) {
  const { cliOnComputer } = useAppPlatform();
  if (target !== NEW_THREAD_TARGET || cliOnComputer === undefined) return null;

  return (
    <div className={UNDER_FIELD}>
      <NewChatFolder executor={executor} computer={cliOnComputer} />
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
  const here = useCliHere();
  return cliOnComputer === undefined || !here ? null : (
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
