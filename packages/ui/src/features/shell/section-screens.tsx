'use client';

import type { ReactElement } from 'react';

import {
  parseShellRoute,
  pathOf,
  type LibraryPage,
  type ShellRoute,
} from '@overture-os/client';

import {
  lazyScreen,
  NarrowPageLoading,
  PageLoadError,
  WidePageLoading,
} from '../../lazy-screen';

/*
 * Every section screen is its own chunk, loaded on the first visit, so a conversation opens without their code. The
 * loading state stands in the column of the screen it waits for; a failed load shows its error there too.
 */
const WIDE = { Loading: WidePageLoading, Fallback: PageLoadError };
const NARROW = { Loading: NarrowPageLoading, Fallback: PageLoadError };

const AccountScreen = lazyScreen(
  () => import('../account/account-screen').then((m) => m.AccountScreen),
  NARROW,
);
const SchedulesScreen = lazyScreen(
  () => import('../schedules/schedules-screen').then((m) => m.SchedulesScreen),
  WIDE,
);
const ScheduleScreen = lazyScreen(
  () => import('../schedules/schedule-screen').then((m) => m.ScheduleScreen),
  NARROW,
);

const ProjectsScreen = lazyScreen(
  () => import('../projects/projects-screen').then((m) => m.ProjectsScreen),
  WIDE,
);
const LibraryScreen = lazyScreen(
  () => import('../library/library-screen').then((m) => m.LibraryScreen),
  WIDE,
);
const RecordPage = lazyScreen(
  () => import('../library/record-page').then((m) => m.RecordPage),
  NARROW,
);
const NewRecordPage = lazyScreen(
  () => import('../library/record-page').then((m) => m.NewRecordPage),
  NARROW,
);
const MemoryPage = lazyScreen(
  () => import('../library/memory-page').then((m) => m.MemoryPage),
  NARROW,
);
const SpaceScreen = lazyScreen(
  () => import('../space/space-screen').then((m) => m.SpaceScreen),
  WIDE,
);
const DocumentPage = lazyScreen(
  () => import('../space/document-page').then((m) => m.DocumentPage),
  WIDE,
);
const FilePage = lazyScreen(
  () => import('../space/file-page').then((m) => m.FilePage),
  WIDE,
);
const AppPage = lazyScreen(
  () => import('../apps/app-page').then((m) => m.AppPage),
  WIDE,
);
const TasksScreen = lazyScreen(
  () => import('../tracker/tasks-screen').then((m) => m.TasksScreen),
  WIDE,
);
const TaskScreen = lazyScreen(
  () => import('../tracker/task-screen').then((m) => m.TaskScreen),
  WIDE,
);

function libraryScreenOf(page: LibraryPage): ReactElement {
  switch (page.kind) {
    case 'list':
      return <LibraryScreen />;
    case 'record':
      return <RecordPage key={page.id} id={page.id} />;
    case 'new':
      return <NewRecordPage key={page.recordKind} kind={page.recordKind} />;
    case 'memory':
      return <MemoryPage key={page.id} id={page.id} variant="library" />;
  }
}

/** A record's screen has the record's key: the dialogs, drafts and focus of one never carry over to the next. */
function screenOf(route: ShellRoute): ReactElement | null {
  switch (route.kind) {
    case 'account':
      return <AccountScreen />;
    case 'schedules':
      return <SchedulesScreen />;
    case 'schedule':
      return <ScheduleScreen key={route.scheduleId} id={route.scheduleId} />;
    case 'projects':
      return <ProjectsScreen />;
    case 'library':
      return libraryScreenOf(route.page);
    case 'space':
      return <SpaceScreen />;
    case 'document':
      return (
        <DocumentPage key={route.documentId} documentId={route.documentId} />
      );
    case 'file':
      return <FilePage key={route.fileId} fileId={route.fileId} />;
    case 'app':
      return <AppPage key={route.appId} id={route.appId} />;
    case 'tracker':
      return <TasksScreen />;
    case 'trackerTask':
      return <TaskScreen key={route.taskId} id={route.taskId} />;
    default:
      return null;
  }
}

/** The screen of a section by its path; nothing where `hasSectionScreen` says there is none. */
export const SectionScreen = ({ path }: { path: string }) =>
  screenOf(parseShellRoute(path));

/** Whether an address of the site leads to a section that every app has; a project's page is the chat's own. */
export const hasSectionScreen = (address: string): boolean => {
  const route = parseShellRoute(pathOf(address));
  return route.kind === 'project' || screenOf(route) !== null;
};
