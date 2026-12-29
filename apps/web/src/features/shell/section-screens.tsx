'use client';

import dynamic from 'next/dynamic';
import {
  NarrowPageLoading,
  orOnFailure,
  PageLoadError,
  WidePageLoading,
  useShellServices,
} from '@overture-os/ui';
import { parseShellRoute } from '@overture-os/client';

/*
 * Every section screen is its own chunk, loaded on the first visit, so a conversation opens without their code. The
 * loading state stands in the column of the screen it waits for; a failed load shows its error there too.
 */
const AccountScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/account/account-screen').then((m) => m.AccountScreen),
      PageLoadError,
    ),
  { loading: NarrowPageLoading },
);
const AdminGate = dynamic(
  () =>
    orOnFailure(
      import('@/features/admin/admin-gate').then((m) => m.AdminGate),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const AppPage = dynamic(
  () =>
    orOnFailure(
      import('@/features/apps/app-page').then((m) => m.AppPage),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const SpaceScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/space/space-screen').then((m) => m.SpaceScreen),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const DocumentPage = dynamic(
  () =>
    orOnFailure(
      import('@/features/space/document-page').then((m) => m.DocumentPage),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const FilePage = dynamic(
  () =>
    orOnFailure(
      import('@/features/space/file-page').then((m) => m.FilePage),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const MemoryPage = dynamic(
  () =>
    orOnFailure(
      import('@/features/library/memory/memory-page').then((m) => m.MemoryPage),
      PageLoadError,
    ),
  { loading: NarrowPageLoading },
);
const LibraryScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/library/library-screen').then((m) => m.LibraryScreen),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const ScheduleScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/schedules/schedule-screen').then(
        (m) => m.ScheduleScreen,
      ),
      PageLoadError,
    ),
  { loading: NarrowPageLoading },
);
const SchedulesScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/schedules/schedules-screen').then(
        (m) => m.SchedulesScreen,
      ),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const TaskScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/tracker/task-screen').then((m) => m.TaskScreen),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const TasksScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/tracker/tasks-screen').then((m) => m.TasksScreen),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const RecordPage = dynamic(
  () =>
    orOnFailure(
      import('@/features/library/record-page').then((m) => m.RecordPage),
      PageLoadError,
    ),
  { loading: NarrowPageLoading },
);
const NewRecordPage = dynamic(
  () =>
    orOnFailure(
      import('@/features/library/record-page').then((m) => m.NewRecordPage),
      PageLoadError,
    ),
  { loading: NarrowPageLoading },
);

/**
 * The section's screen by its path: `/account` — "My access"; `/admin/…` — the panel behind `AdminGate`; `/library` — the
 * library list; `/library/<id>` — the record page; `/schedules` — the schedules list; `/schedules/<id>` — a schedule's
 * page; `/tasks` — the tracker's list; `/tasks/<id>` — a task's screen; `/space` — "Space"; `/space/documents/<id>` and
 * `/space/files/<id>` — a document's and a file's page; `/apps/<id>` — an app's page.
 */
export function WebSectionScreen({ path }: { path: string }) {
  const route = parseShellRoute(path);
  const services = useShellServices();

  if (route.kind === 'account')
    return <AccountScreen currentUser={services.currentUser} />;
  if (route.kind === 'admin') return <AdminGate route={route} />;
  if (route.kind === 'library' && route.page.kind === 'list')
    return <LibraryScreen />;
  // Self-learning ME-01: a deep agent's memory; a new key per deep agent, so nothing of one carries over to the next.
  if (route.kind === 'library' && route.page.kind === 'memory') {
    return (
      <MemoryPage key={route.page.id} id={route.page.id} variant="library" />
    );
  }
  // A new key per record: the copy dialog and focus of one record never carry over to the next.
  if (route.kind === 'library' && route.page.kind === 'record')
    return <RecordPage key={route.page.id} id={route.page.id} />;
  if (route.kind === 'library' && route.page.kind === 'new')
    return (
      <NewRecordPage key={route.page.recordKind} kind={route.page.recordKind} />
    );
  if (route.kind === 'tracker') return <TasksScreen />;
  // A new key per task: the dialogs, the comment draft and the switch of one never carry over to the next.
  if (route.kind === 'trackerTask')
    return <TaskScreen key={route.taskId} id={route.taskId} />;
  if (route.kind === 'space') return <SpaceScreen />;
  // A new key per item: the views, the dialogs and the drafts of one never carry over to the next.
  if (route.kind === 'document')
    return (
      <DocumentPage key={route.documentId} documentId={route.documentId} />
    );
  if (route.kind === 'file')
    return <FilePage key={route.fileId} fileId={route.fileId} />;
  // A new key per app: the dialogs and the screen of one never carry over to the next.
  if (route.kind === 'app')
    return <AppPage key={route.appId} id={route.appId} />;
  if (route.kind === 'schedules') return <SchedulesScreen />;
  // A new key per schedule: the dialogs and the history of one never carry over to the next.
  if (route.kind === 'schedule')
    return <ScheduleScreen key={route.scheduleId} id={route.scheduleId} />;
  return null;
}
