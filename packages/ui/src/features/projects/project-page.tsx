'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';
import {
  describeApiError,
  onNotFound,
  projectApiPath,
  projectsApi,
  PROJECTS_PATH,
} from '@overture-os/client';
import type { ProjectView } from '@overture-os/contracts';
import { isNotFound } from '../../admin-errors';
import { useAppPlatform, useLogger } from '../../app-platform';
import { focusShellTarget } from '../../focus';
import { LinkRowsSkeleton } from '../../link-row';
import { PageHeader, useTitleOnTab } from '../../page-header';
import { TabError } from '../../panel-read';
import { useReadErrors } from '../../read-errors';
import { useResource, type Resource } from '../../use-resource';
import { useSidebar } from '../../sidebar';
import { ThreadTitleField } from '../../thread-title-field';
import { isFinePointer } from '../../use-media-query';
import { useReloadOnAnyChange } from '../../lib/shell/use-reload-on-any-change';
import { useShellServices } from '../../lib/shell/shell-services';
import { ProjectActions } from './project-actions';
import { ProjectFolder } from './project-folder';
import { ProjectLists } from './project-lists';

/** The answers a closed project gives to a request made on its page. */
const CLOSED_CODES: ReadonlySet<string | undefined> = new Set([
  'PROJECT_NOT_FOUND',
  'DOCUMENT_NOT_FOUND',
]);

type ProjectPage = {
  /** Undefined on the page of a conversation or of an ordinary new chat. */
  projectId: string | undefined;
  /** The field of a new name where the title stands on the window's tab: it opens the page's column. */
  columnField: ReactNode;
  read: Resource<ProjectView | undefined>;
  /** Closed to the user or missing: one answer for both. */
  missing: boolean;
};

const ProjectPageContext = createContext<ProjectPage | null>(null);

export function useProjectPage(): ProjectPage {
  const page = useContext(ProjectPageContext);
  if (page === null) throw new Error('No ProjectPageProvider above');
  return page;
}

/**
 * The project of the page on screen, read again when a conversation changes, and its header. The message field below it
 * is the chat's own, so it stays mounted as the page becomes the conversation its first message starts.
 */
export function ProjectPageProvider({
  projectId,
  children,
}: {
  projectId: string | undefined;
  children: ReactNode;
}) {
  const t = useTranslations('projects');
  const logger = useLogger();
  const { projects, status } = useShellServices();
  const listed = useStore(projects, (state) =>
    projectId === undefined ? undefined : state.records?.get(projectId),
  );
  const read = useResource<ProjectView | undefined>(
    () =>
      projectId === undefined
        ? Promise.resolve(undefined)
        : projectsApi.get(projectId),
    projectId ?? '',
    'projects',
    useReadErrors(),
  );
  const { data, error, reload } = read;
  useReloadOnAnyChange(() => {
    if (projectId !== undefined) reload();
  });

  useEffect(() => {
    if (projectId === undefined) return;
    return onNotFound(({ path, code }) => {
      if (CLOSED_CODES.has(code) && path !== projectApiPath(projectId))
        reload();
    });
  }, [projectId, reload]);

  // The project was opened to the user or renamed after the list was read: the list is read once more.
  useEffect(() => {
    if (data === undefined) return;
    status.getState().setProjectClosed(data.id, false);
    const inList = projects.summaryOf(data.id);
    if (inList !== undefined && inList?.name !== data.name)
      void projects.refresh();
  }, [data, projects, status]);

  const { settings } = useSidebar();
  useEffect(() => {
    if (data !== undefined) settings.receive(data.id, data.preferences);
  }, [data, settings]);

  useEffect(() => {
    if (projectId !== undefined)
      focusShellTarget(isFinePointer() ? 'composer' : 'page-title', logger);
  }, [projectId, logger]);

  const { newName, rename } = useProjectRename(read);
  // The name from the list stands until the project is read.
  const name = newName ?? (data ?? listed)?.name;
  const missing = projectId !== undefined && isNotFound(error);

  const menuRef = useRef<HTMLButtonElement>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const titleOnTab = useTitleOnTab();
  const closeField = (): void => {
    setRenamingId(null);
    menuRef.current?.focus();
  };
  const nameField =
    data !== undefined && name !== undefined && data.id === renamingId ? (
      <ThreadTitleField
        label={t('nameLabel')}
        initialTitle={name}
        onSave={(next) => {
          closeField();
          void rename(next);
        }}
        onCancel={closeField}
      />
    ) : undefined;
  const columnField = titleOnTab ? nameField : undefined;
  const page = useMemo(
    () => ({ projectId, columnField, read, missing }),
    // The resource is a new object on every render: its parts say whether it changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectId, columnField, read.status, data, error, reload, missing],
  );
  return (
    <ProjectPageContext.Provider value={page}>
      {projectId !== undefined && !missing && (
        <PageHeader
          title={name ?? t('title')}
          loading={name === undefined && read.status !== 'error'}
          parents={
            name === undefined
              ? []
              : [{ title: t('title'), href: PROJECTS_PATH }]
          }
          titleField={
            titleOnTab || nameField === undefined ? undefined : (
              <div className="min-w-16 flex-1">{nameField}</div>
            )
          }
          // Below 768 px the actions leave the line to the field of the name.
          oneLine={titleOnTab || nameField === undefined}
        >
          {data !== undefined && name !== undefined && (
            <ProjectActions
              key={data.id}
              id={data.id}
              name={name}
              own={isOwn(data)}
              menuRef={menuRef}
              onRename={() => setRenamingId(data.id)}
            />
          )}
        </PageHeader>
      )}
      {children}
    </ProjectPageContext.Provider>
  );
}

/** Only the owner's answer says who the project is open to. */
const isOwn = (project: ProjectView): boolean => project.shares !== undefined;

/** The owner's new name stands at once, over the project as it was read before; a refusal takes it back. */
function useProjectRename({
  data,
  reload,
}: Resource<ProjectView | undefined>): {
  newName: string | undefined;
  rename: (name: string) => Promise<void>;
} {
  const t = useTranslations('projects');
  const logger = useLogger();
  const { projects } = useShellServices();
  const [renamed, setRenamed] = useState<{
    over: ProjectView;
    name: string;
  } | null>(null);

  async function rename(name: string): Promise<void> {
    if (data === undefined) return;
    setRenamed({ over: data, name });
    try {
      await projectsApi.rename(data.id, name);
      logger.info('projects: renamed', { projectId: data.id });
      void projects.refresh();
      reload();
    } catch (error) {
      logger.warn('projects: rename refused', {
        projectId: data.id,
        ...describeApiError(error),
      });
      setRenamed(null);
      toast.error(t('renameFailed'));
    }
  }

  return {
    newName:
      renamed !== null && renamed.over === data ? renamed.name : undefined,
    rename,
  };
}

/** What stands above the message field of a project's page until its first message starts a conversation. */
export function ProjectOverview() {
  const t = useTranslations('projects');
  const tPanel = useTranslations('shell.panel');
  const { projectId, columnField, read } = useProjectPage();
  const { projectsOnComputer } = useAppPlatform();
  return (
    <div className="flex flex-1 flex-col gap-6 pb-8">
      {columnField}
      {read.status === 'error' && (
        <TabError text={tPanel('loadError')} onRetry={read.reload} />
      )}
      {read.status === 'loading' && <LinkRowsSkeleton />}
      {read.data !== undefined && !isOwn(read.data) && (
        <p className="text-caption text-muted-foreground px-1">
          {t('owner', { name: read.data.owner.name })}
        </p>
      )}
      {read.data !== undefined && projectsOnComputer !== undefined && (
        <ProjectFolder
          // The lists beside it stand under the project's id: equal keys would draw the row twice.
          key={`folder:${read.data.id}`}
          projectId={read.data.id}
          computer={projectsOnComputer}
        />
      )}
      {read.data !== undefined && (
        <ProjectLists key={projectId} project={read.data} />
      )}
    </div>
  );
}
