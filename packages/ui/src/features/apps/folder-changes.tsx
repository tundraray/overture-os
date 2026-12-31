'use client';

import {
  extractToolResult,
  useDataSources,
  useTriggerAction,
  type BindSource,
} from '@openuidev/react-lang';
import { CheckIcon, CircleXIcon, LoaderCircleIcon } from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslations } from 'use-intl';

import { uploadedTile } from '@overture-os/client';
import {
  PROJECT_FOLDER_ACTIONS,
  type AppComponentProps,
  type ChangedFile,
} from '@overture-os/contracts';

import { useAppPlatform, type ProjectsOnComputer } from '../../app-platform';
import { Button } from '../../button';
import { fileKindIcon, FileName } from '../../conversation-file';
import { FolderName, FolderRow } from '../../folder-row';
import { useShellServices } from '../../lib/shell/shell-services';
import { mayChangeFiles } from '../../project-folder-call';
import { failedText } from '../../server-text';
import { Skeleton } from '../../skeleton';
import { StatusGlyph } from '../../status-glyph';
import { useResource, type Resource } from '../../use-resource';
import { cn } from '../../utils';
import { useFeedSelector } from '../chat/feed/feed-context';

import { sourceId, StateLine, useBlockState } from './app-block';
import { useAppScreen } from './app-screen-context';
import { isFailure, type CallFailure } from './call-outcome';
import { failureReason } from './failure-reason';
import type { OpenPlugin } from './plugin-calls';

/** What the parts of the tab share: its plugin, the folder of the project on this computer and the reading again. */
type FolderTab = {
  plugin: OpenPlugin;
  folder: Resource<string | null>;
  refresh: () => void;
};

/**
 * The uncommitted changes of the project's folder. The list comes from the user's computer through the server;
 * only the path of the folder comes from the app's window.
 */
export function FolderChanges({
  props,
  bindSource,
}: {
  props: AppComponentProps['FolderChanges'];
  bindSource: BindSource | undefined;
}) {
  const { plugin } = useAppScreen();
  if (plugin === null) {
    throw new Error("The folder's changes are drawn outside a shipped plugin");
  }

  const { projectsOnComputer } = useAppPlatform();
  const { projectId } = plugin;

  const folder = useResource(
    async () =>
      projectId == null || projectsOnComputer === undefined
        ? null
        : (await projectsOnComputer.read(projectId)).folder,
    projectId ?? '',
    'project folder',
  );

  const state = useBlockState(bindSource, props);
  const sources = useDataSources();
  const triggerAction = useTriggerAction();

  const refresh = (): void => {
    const id = sourceId(bindSource);

    const queries =
      id === undefined ? undefined : sources?.components[id]?.queries;

    void triggerAction('', undefined, {
      steps: (queries ?? []).map((statementId) => ({
        type: 'run',
        statementId,
        refType: 'query',
      })),
    });
  };

  const listed = state.kind === 'data' || state.kind === 'empty';

  useFolderCallEnd(() => {
    if (listed) refresh();
  });

  const tab: FolderTab = { plugin, folder, refresh };

  const reading = listed && state.reloading;
  return (
    <div
      {...bindSource?.()}
      aria-busy={state.kind === 'loading' || reading || undefined}
      className="flex min-w-0 flex-col gap-3"
    >
      {state.kind === 'loading' ? (
        <ChangesSkeleton />
      ) : listed ? (
        <FolderFiles
          tab={tab}
          changes={props.changes}
          reading={reading}
          addAction={props.addAction}
        />
      ) : (
        <NoChangesRead tab={tab} failure={state} addAction={props.addAction} />
      )}
    </div>
  );
}

/** Tells each end of a call in the conversation that may have changed the folder's files, but not the ends of its history. */
function useFolderCallEnd(onEnd: () => void): void {
  const lastEnd = useFeedSelector(
    ({ view }) =>
      view === null
        ? null
        : (view.entries.findLast(
            (entry) =>
              entry.kind === 'tool_result' &&
              mayChangeFiles(entry.content.tool),
          )?.seq ?? 0),
    null,
  );

  const seen = useRef(lastEnd);
  const ended = useEffectEvent(onEnd);

  useEffect(() => {
    const before = seen.current;
    seen.current = lastEnd;
    if (before !== null && lastEnd !== null && lastEnd > before) ended();
  }, [lastEnd]);
}

const ROWS = [0, 1, 2];

function ChangesSkeleton() {
  return (
    <div className="flex flex-col">
      {ROWS.map((row) => (
        <div key={row} className="touch:h-10 flex h-7 items-center">
          <Skeleton className="h-5 w-full" />
        </div>
      ))}
    </div>
  );
}

/** The error in place of the list, the choice of the folder on this computer, and that of a file once it is chosen. */
function NoChangesRead({
  tab,
  failure,
  addAction,
}: {
  tab: FolderTab;
  failure: CallFailure;
  addAction: string;
}) {
  const t = useTranslations('apps');
  const { projectsOnComputer } = useAppPlatform();
  const { projectId } = tab.plugin;
  const folder = tab.folder.data;
  return (
    <>
      <StateLine
        Icon={CircleXIcon}
        danger
        text={t('folder.failed')}
        note={failureReason(t, failure)}
        onRetry={tab.refresh}
      />
      {projectsOnComputer !== undefined &&
        projectId != null &&
        folder !== undefined && (
          <FolderRow
            folder={folder}
            choose={() => projectsOnComputer.chooseFolder(projectId)}
            onChosen={() => {
              tab.folder.reload();
              tab.refresh();
            }}
          />
        )}
      {folder != null && <OnlyOtherFile tab={tab} addAction={addAction} />}
    </>
  );
}

/** Where a file is on its way to the message being written. */
type Adding =
  { kind: 'adding' } | { kind: 'added' } | { kind: 'failed'; text: ReactNode };

type FileAdding = {
  /** By the path of the file; a file nobody added has none. */
  states: Readonly<Record<string, Adding>>;
  /** The tab has no conversation yet to add a file to. */
  needsChat: boolean;
  add: (path: string) => void;
  /** The list was read again: only what is still on its way stays. */
  forget: () => void;
};

/** Uploads files by the plugin's action, the same one the agent calls, and attaches each to the message being written. */
function useFileAdding(plugin: OpenPlugin, action: string): FileAdding {
  const t = useTranslations('apps');
  const tErrors = useTranslations('errors');
  const { client, log } = useAppScreen();
  const { announcer, composerSeed } = useShellServices();
  const { threadId } = plugin.place;
  const [states, setStates] = useState<Readonly<Record<string, Adding>>>({});

  const add = async (path: string): Promise<void> => {
    if (client === null || threadId === undefined) {
      throw new Error('A file is added in the preview or before the chat');
    }

    const put = (state: Adding): void =>
      setStates((current) => ({ ...current, [path]: state }));

    put({ kind: 'adding' });
    const call = client.callTool({ name: action, arguments: { path } });
    const started = log.getState().lastCall;
    if (started === null) throw new Error('The call did not start');

    // A claimed call is a press of the action, not a reading of the screen.
    started.claim();
    // The client has logged a failure, and the log of calls holds how it reads.
    const [answer] = await Promise.allSettled([call]);
    const outcome = await started.outcome;
    if (answer.status === 'fulfilled') {
      const file = PROJECT_FOLDER_ACTIONS.add_file.value.parse(
        extractToolResult(answer.value),
      );

      composerSeed.addFiles(threadId, [uploadedTile(file)]);
      put({ kind: 'added' });
      announcer.getState().announce('apps.folder.added');
    } else if (isFailure(outcome)) {
      put({ kind: 'failed', text: failureText(outcome) });
    }
  };

  /** The tool's own text is English, so it follows a translated lead. */
  const failureText = (failure: CallFailure): ReactNode =>
    failure.kind === 'error' && 'text' in failure.reason
      ? failedText(tErrors, 'action', failure.reason.text)
      : failureReason(t, failure);

  return {
    states,
    needsChat: threadId === undefined,
    add: (path) => void add(path),
    forget: () =>
      setStates((current) =>
        Object.fromEntries(
          Object.entries(current).filter(([, { kind }]) => kind === 'adding'),
        ),
      ),
  };
}

/** The folder, its changed files and the choice of any other file. */
function FolderFiles({
  tab,
  changes,
  reading,
  addAction,
}: {
  tab: FolderTab;
  changes: AppComponentProps['FolderChanges']['changes'];
  /** The list is being read again; the shown one stays meanwhile. */
  reading: boolean;
  addAction: string;
}) {
  const t = useTranslations('apps.folder');
  const titleId = useId();
  const adding = useFileAdding(tab.plugin, addAction);
  const [wasReading, setWasReading] = useState(reading);
  if (wasReading !== reading) {
    setWasReading(reading);
    if (!reading) adding.forget();
  }

  const files = changes.repository ? changes.files : [];
  return (
    <>
      <div className="flex min-h-8 items-center justify-end gap-2">
        {tab.folder.data != null && <FolderName path={tab.folder.data} />}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0 aria-disabled:opacity-50"
          disabled={reading}
          focusableWhenDisabled
          onClick={tab.refresh}
        >
          {reading && <StatusGlyph Icon={LoaderCircleIcon} spinning />}
          {t('refresh')}
        </Button>
      </div>
      {files.length === 0 ? (
        <p className="text-muted-foreground text-ui">
          {t(changes.repository ? 'noChanges' : 'noGit')}
        </p>
      ) : (
        <section aria-labelledby={titleId} className="flex flex-col gap-1">
          <h4 id={titleId} className="text-ui font-medium">
            {t('title', { count: files.length })}
          </h4>
          <ul className="flex flex-col">
            {files.map((file) => (
              <ChangedFileRow key={file.path} file={file} adding={adding} />
            ))}
          </ul>
        </section>
      )}
      <OtherFile
        tab={tab}
        adding={adding}
        listed={files.map(({ path }) => path)}
      />
    </>
  );
}

function ChangedFileRow({
  file,
  adding,
}: {
  file: ChangedFile;
  adding: FileAdding;
}) {
  const t = useTranslations('apps.folder');
  const reasonId = useId();
  const { path, status } = file;
  const state = adding.states[path];
  const deleted = status === 'deleted';
  const Icon = fileKindIcon(path);
  const needsChat = !deleted && adding.needsChat;
  return (
    <li className="flex flex-col">
      <div className="touch:min-h-10 flex min-h-7 items-center gap-2">
        {/* eslint-disable-next-line react-hooks/static-components -- fileKindIcon only selects module-level icon components. */}
        <Icon aria-hidden className="text-muted-foreground size-4 shrink-0" />
        <span
          className="flex min-w-0 flex-1"
          title={file.status === 'renamed' ? `${file.from} → ${path}` : path}
        >
          <FileName
            name={path}
            className={cn('text-ui', deleted && 'text-muted-foreground')}
          />
        </span>
        <span className="text-muted-foreground text-caption shrink-0">
          {t(`status.${status}`)}
        </span>
        {state?.kind === 'added' ? (
          <AddedMark />
        ) : (
          !deleted && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 shrink-0 aria-disabled:opacity-50"
              aria-label={t('addLabel', { file: path })}
              aria-describedby={needsChat ? reasonId : undefined}
              disabled={state?.kind === 'adding' || needsChat}
              focusableWhenDisabled
              onClick={() => adding.add(path)}
            >
              {state?.kind === 'adding' ? (
                <StatusGlyph Icon={LoaderCircleIcon} spinning />
              ) : (
                t('add')
              )}
            </Button>
          )
        )}
      </div>
      {needsChat && <StartChatFirst id={reasonId} />}
      {state?.kind === 'failed' && <Failure text={state.text} />}
    </li>
  );
}

/** One function for all renders, so it runs only when the element appears. */
function takeLostFocus(element: HTMLElement | null): void {
  if (document.activeElement === document.body) {
    element?.focus({ preventScroll: true });
  }
}

/** Stands in place of the button that added the file and takes the focus the button lost. */
function AddedMark() {
  const t = useTranslations('apps.folder');
  return (
    <span
      ref={takeLostFocus}
      tabIndex={-1}
      className="text-muted-foreground text-caption flex shrink-0 items-center gap-1.5 px-3 outline-none"
    >
      <CheckIcon aria-hidden className="size-4" />
      {t('added')}
    </span>
  );
}

function StartChatFirst({ id }: { id: string }) {
  const t = useTranslations('apps.control');
  return (
    <p id={id} className="text-muted-foreground text-caption break-words">
      {t('startChat')}
    </p>
  );
}

const Failure = ({ text }: { text: ReactNode }) => (
  <p role="alert" className="text-destructive text-caption break-words">
    {text}
  </p>
);

/** The choice of a file where there is no list of changes. */
function OnlyOtherFile({
  tab,
  addAction,
}: {
  tab: FolderTab;
  addAction: string;
}) {
  const adding = useFileAdding(tab.plugin, addAction);
  return <OtherFile tab={tab} adding={adding} listed={[]} />;
}

/** Any file of the folder, chosen in the system's window; absent where the app opens none. */
function OtherFile({
  tab,
  adding,
  listed,
}: {
  tab: FolderTab;
  adding: FileAdding;
  /** The files whose own rows show how they were added. */
  listed: readonly string[];
}) {
  const { projectsOnComputer } = useAppPlatform();
  const { projectId } = tab.plugin;
  return projectsOnComputer === undefined || projectId == null ? null : (
    <OtherFileButton
      computer={projectsOnComputer}
      projectId={projectId}
      adding={adding}
      listed={listed}
    />
  );
}

function OtherFileButton({
  computer,
  projectId,
  adding,
  listed,
}: {
  computer: ProjectsOnComputer;
  projectId: string;
  adding: FileAdding;
  listed: readonly string[];
}) {
  const t = useTranslations('apps.folder');
  const reasonId = useId();
  const [choosing, setChoosing] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);

  const state =
    chosen === null || listed.includes(chosen)
      ? undefined
      : adding.states[chosen];

  const choose = async (): Promise<void> => {
    setChoosing(true);
    setRefused(null);
    setChosen(null);

    try {
      const file = await computer.chooseFile(projectId);
      if (file.status === 'outside') setRefused(t('outside'));
      if (file.status === 'chosen') {
        setChosen(file.path);
        adding.add(file.path);
      }
    } catch {
      // The main process has logged why the window or the check of the file failed.
      setRefused(t('unavailable'));
    } finally {
      setChoosing(false);
    }
  };

  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="aria-disabled:opacity-50"
        aria-describedby={adding.needsChat ? reasonId : undefined}
        disabled={choosing || state?.kind === 'adding' || adding.needsChat}
        focusableWhenDisabled
        onClick={() => void choose()}
      >
        {state?.kind === 'adding' && (
          <StatusGlyph Icon={LoaderCircleIcon} spinning />
        )}
        {t('addOther')}
      </Button>
      {adding.needsChat && <StartChatFirst id={reasonId} />}
      {refused !== null && <Failure text={refused} />}
      {state?.kind === 'failed' && <Failure text={state.text} />}
      {state?.kind === 'added' && chosen !== null && (
        <div className="flex max-w-full items-center">
          <FileName name={chosen} />
          <AddedMark />
        </div>
      )}
    </div>
  );
}
