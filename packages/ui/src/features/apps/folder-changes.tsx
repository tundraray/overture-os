'use client';

import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  CheckIcon,
  CircleXIcon,
  FolderIcon,
  LoaderCircleIcon,
  LockIcon,
  MonitorIcon,
} from 'lucide-react';
import {
  useDataSources,
  useTriggerAction,
  type BindSource,
} from '@openuidev/react-lang';
import { useTranslations } from 'use-intl';
import type { AppComponentProps, ChangedFile } from '@overture-os/contracts';
import { useAppPlatform, type ProjectsOnComputer } from '../../app-platform';
import { Button } from '../../button';
import { FileName, fileKindIcon } from '../../conversation-file';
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
import { isFailure, type CallFailure, type CallOutcome } from './call-outcome';
import { failureReason } from './failure-reason';
import type { PluginScreen } from './plugin-calls';

/** What the parts of the tab share: its plugin, the folder of the project on this computer and the reading again. */
type FolderTab = {
  plugin: PluginScreen;
  folder: Resource<string | null>;
  refresh: () => void;
};

/**
 * The uncommitted changes of the project's folder. The list comes from the user's computer through the server, which
 * also names the reason when there is none; only the path of the folder comes from the app's window.
 */
export function FolderChanges({
  props,
  bindSource,
}: {
  props: AppComponentProps['FolderChanges'];
  bindSource: BindSource | undefined;
}) {
  const { plugin } = useAppScreen();
  if (plugin === null)
    throw new Error("The folder's changes are drawn outside a shipped plugin");
  const { projectsOnComputer } = useAppPlatform();
  const { projectId, reload } = plugin;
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
    reload();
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

/** Why there is no list, and what the user can do about it. */
function NoChangesRead({
  tab,
  failure,
  addAction,
}: {
  tab: FolderTab;
  failure: CallFailure;
  addAction: string;
}) {
  const t = useTranslations('apps.folder');
  const { projectId } = tab.plugin;
  if (failure.kind !== 'plugin_action')
    return (
      <StateLine
        Icon={CircleXIcon}
        danger
        text={t('failed')}
        onRetry={tab.refresh}
      />
    );
  switch (failure.reason) {
    case 'desktop_required':
      return <StateLine Icon={MonitorIcon} text={t('inDesktop')} />;
    case 'folder_not_chosen':
      if (projectId === undefined) return <ChangesSkeleton />;
      return projectId === null ? (
        <StateLine Icon={FolderIcon} text={t('noProject')} />
      ) : (
        <ChooseFolder tab={tab} projectId={projectId} path={null}>
          <p className="text-ui text-foreground">{t('choose')}</p>
        </ChooseFolder>
      );
    case 'folder_unavailable':
      if (projectId != null)
        return (
          <ChooseFolder
            tab={tab}
            projectId={projectId}
            path={tab.folder.data ?? null}
          >
            <p className="text-destructive text-caption flex items-center gap-1.5">
              <CircleXIcon aria-hidden className="size-3.5 shrink-0" />
              {failure.text}
            </p>
          </ChooseFolder>
        );
      break;
    // Without git only the list is missing: a file is still added.
    case 'program_missing':
      return (
        <>
          <StateLine
            Icon={LockIcon}
            text={failure.text}
            onRetry={tab.refresh}
          />
          <OnlyOtherFile tab={tab} addAction={addAction} />
        </>
      );
  }
  return (
    <StateLine Icon={LockIcon} text={failure.text} onRetry={tab.refresh} />
  );
}

/** The folder with its button; `children` — what is wrong with it. */
function ChooseFolder({
  tab,
  projectId,
  path,
  children,
}: {
  tab: FolderTab;
  projectId: string;
  path: string | null;
  children: ReactNode;
}) {
  const { projectsOnComputer } = useAppPlatform();
  return (
    <div className="flex flex-col gap-1">
      {path === null && children}
      {projectsOnComputer !== undefined && (
        <FolderRow
          folder={path}
          projectId={projectId}
          computer={projectsOnComputer}
          onChosen={() => {
            tab.folder.reload();
            tab.refresh();
          }}
        />
      )}
      {path !== null && children}
    </div>
  );
}

/** Where a file is on its way to the conversation. */
type Adding =
  { kind: 'adding' } | { kind: 'added' } | { kind: 'failed'; text: ReactNode };

type FileAdding = {
  /** By the path of the file; a file nobody added has none. */
  states: Readonly<Record<string, Adding>>;
  /** Why no file can be added now; `null` — it can. */
  unavailable: string | null;
  add: (path: string) => void;
  /** The list was read again: only what is still on its way stays. */
  forget: () => void;
};

/** Adds files by the plugin's action, the same one the agent calls; each result is announced once. */
function useFileAdding(plugin: PluginScreen, action: string): FileAdding {
  const t = useTranslations('apps');
  const tErrors = useTranslations('errors');
  const { client, log } = useAppScreen();
  const { announcer } = useShellServices();
  const [states, setStates] = useState<Readonly<Record<string, Adding>>>({});

  const add = async (path: string): Promise<void> => {
    if (client === null) throw new Error('A file is added in the preview');
    const put = (state: Adding): void =>
      setStates((current) => ({ ...current, [path]: state }));
    put({ kind: 'adding' });
    const call = client.callTool({ name: action, arguments: { path } });
    const started = log.getState().lastCall;
    if (started === null) throw new Error('The call did not start');
    // A claimed call is a press of the action, not a reading of the screen.
    started.claim(() => {});
    // The client has logged a failure, and the log of calls holds how it reads.
    await Promise.allSettled([call]);
    const outcome = await started.outcome;
    if (outcome.kind === 'ok') {
      put({ kind: 'added' });
      announcer.getState().announce('apps.folder.added');
    } else put({ kind: 'failed', text: failureText(outcome) });
  };

  /** The tool's own text is English, so it follows a translated lead. */
  const failureText = (outcome: CallOutcome): ReactNode => {
    if (!isFailure(outcome)) return t('control.stopped');
    return outcome.kind === 'error' && 'text' in outcome.reason
      ? failedText(tErrors, 'action', outcome.reason.text)
      : failureReason(t, outcome);
  };

  return {
    states,
    unavailable: plugin.unavailable(action),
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
  const more = changes.repository ? changes.more : 0;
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
            {t('title', { count: files.length + more })}
          </h4>
          <ul className="flex flex-col">
            {files.map((file) => (
              <ChangedFileRow key={file.path} file={file} adding={adding} />
            ))}
          </ul>
          {more > 0 && (
            <p className="text-muted-foreground text-caption">
              {t('more', { count: more })}
            </p>
          )}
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
  const reason = deleted ? null : adding.unavailable;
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
              aria-describedby={reason === null ? undefined : reasonId}
              disabled={state?.kind === 'adding' || reason !== null}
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
      <Reason id={reasonId} text={reason} />
      {state?.kind === 'failed' && <Failure text={state.text} />}
    </li>
  );
}

/** One function for all renders, so it runs only when the element appears. */
function takeLostFocus(element: HTMLElement | null): void {
  if (document.activeElement === document.body)
    element?.focus({ preventScroll: true });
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

const Reason = ({ id, text }: { id: string; text: string | null }) =>
  text !== null && (
    <p id={id} className="text-muted-foreground text-caption break-words">
      {text}
    </p>
  );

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
  const tErrors = useTranslations('errors');
  const reasonId = useId();
  const [choosing, setChoosing] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const state =
    chosen === null || listed.includes(chosen)
      ? undefined
      : adding.states[chosen];
  const reason = adding.unavailable;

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
      setRefused(tErrors('actionUnavailable.folder_unavailable'));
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
        aria-describedby={reason === null ? undefined : reasonId}
        disabled={choosing || state?.kind === 'adding' || reason !== null}
        focusableWhenDisabled
        onClick={() => void choose()}
      >
        {state?.kind === 'adding' && (
          <StatusGlyph Icon={LoaderCircleIcon} spinning />
        )}
        {t('addOther')}
      </Button>
      <Reason id={reasonId} text={reason} />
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
