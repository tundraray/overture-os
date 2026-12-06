import { z } from 'zod';
import {
  AgentMemoryViewSchema,
  CopyResultSchema,
  LibraryChoicesSchema,
  LibrarySettingsSchema,
  MemoryHistoryViewSchema,
  PluginEnabledSchema,
  RecordDetailSchema,
  RecordSummarySchema,
  TestRunStartedSchema,
  TestRunTakenSchema,
  TestRunViewSchema,
  TrainingActivatedSchema,
  TrainingStartedSchema,
  TrainingStateSchema,
  TrainingViewSchema,
  type ActivateTestRunBody,
  type AgentMemoryView,
  type CopyRecordBody,
  type CopyResult,
  type CreateLibraryBody,
  type CreateRecordBody,
  type Language,
  type LibraryChoices,
  type LibrarySettings,
  type MemoryHistoryView,
  type PluginEnabled,
  type RecordAudienceBody,
  type RecordDetail,
  type RecordSummary,
  type RevertMemoryBody,
  type RollbackRecordBody,
  type StartTestRunBody,
  type TestRunStarted,
  type TestRunTaken,
  type TestRunView,
  type TrainingActivated,
  type TrainingStarted,
  type TrainingState,
  type TrainingView,
  type UpdateLibraryBody,
  type UpdateLibrarySettingsBody,
  type UpdateRecordBody,
} from '@overture-os/contracts';
import { apiRequest } from '@/lib/api/api-request';
import type { EditorMode } from './agent-fields';

/**
 * The employee's library client (design-web.md): one function per route of
 * design-library.md, each one `apiRequest` parsed by the contract schema. The employee is never sent:
 * the server takes them from the session (ADR-0012).
 */

const recordRoute = (id: string): string =>
  `/api/library/${encodeURIComponent(id)}`;

const testRunRoute = (id: string): string =>
  `/api/test-runs/${encodeURIComponent(id)}`;

const RecordSummaryListSchema = z.array(RecordSummarySchema);

export const libraryApi = {
  /** The records the viewer sees, by name. */
  list: (): Promise<RecordSummary[]> =>
    apiRequest({ path: '/api/library', schema: RecordSummaryListSchema }),
  get: (id: string): Promise<RecordDetail> =>
    apiRequest({ path: recordRoute(id), schema: RecordDetailSchema }),
  /** A record with content, or a plugin: its name and description, its first version empty. */
  create: (body: CreateLibraryBody): Promise<RecordDetail> =>
    apiRequest({
      path: '/api/library',
      method: 'POST',
      body,
      schema: RecordDetailSchema,
    }),
  /**
   * `body.version` is the version the edit started from (Invariant 2). On a plugin it is a release: the server builds
   * the records from the plugin's own and takes the name, description and the servers the lead added.
   */
  save: (id: string, body: UpdateLibraryBody): Promise<RecordDetail> =>
    apiRequest({
      path: recordRoute(id),
      method: 'PUT',
      body,
      schema: RecordDetailSchema,
    }),
  /** The plugin's holders: "all", roles, employees. */
  saveAudience: (id: string, body: RecordAudienceBody): Promise<RecordDetail> =>
    apiRequest({
      path: `${recordRoute(id)}/audience`,
      method: 'PUT',
      body,
      schema: RecordDetailSchema,
    }),
  /** `version` — the plugin's active version the lead saw; the answer is the plugin after the rollback. */
  rollback: (id: string, version: number): Promise<RecordDetail> =>
    apiRequest({
      path: `${recordRoute(id)}/rollback`,
      method: 'POST',
      body: { version } satisfies RollbackRecordBody,
      schema: RecordDetailSchema,
    }),
  /** Brings a record taken out of its plugin back; the answer is the record. */
  restore: (id: string): Promise<RecordDetail> =>
    apiRequest({
      path: `${recordRoute(id)}/restore`,
      method: 'POST',
      schema: RecordDetailSchema,
    }),
  /** The viewer turns a plugin on or off for himself. */
  setEnabled: (id: string, enabled: boolean): Promise<PluginEnabled> =>
    apiRequest({
      path: `${recordRoute(id)}/enabled`,
      method: 'PUT',
      body: { enabled } satisfies PluginEnabled,
      schema: PluginEnabledSchema,
    }),
  /** `language` is the page's: the copy mark and an unrenamed built-in name are written in it (i18n Flow 4). */
  copy: (id: string, language: Language): Promise<CopyResult> =>
    apiRequest({
      path: `${recordRoute(id)}/copy`,
      method: 'POST',
      body: { language } satisfies CopyRecordBody,
      schema: CopyResultSchema,
    }),
  /** A copy of the viewer's own record into a plugin he leads, by the same route as `copy`. */
  copyToPlugin: (
    id: string,
    pluginId: string,
    language: Language,
  ): Promise<CopyResult> =>
    apiRequest({
      path: `${recordRoute(id)}/copy`,
      method: 'POST',
      body: { language, pluginId } satisfies CopyRecordBody,
      schema: CopyResultSchema,
    }),
  remove: (id: string): Promise<void> =>
    apiRequest({ path: recordRoute(id), method: 'DELETE' }),
  /** The deep agent's memory; the library and the panel read the same route (KD-5). */
  memory: (id: string): Promise<AgentMemoryView> =>
    apiRequest({
      path: `${recordRoute(id)}/memory`,
      schema: AgentMemoryViewSchema,
    }),
  /** 204 also when the agent has no such record. */
  deleteMemory: (id: string, memoryId: string): Promise<void> =>
    apiRequest({
      path: `${recordRoute(id)}/memory/${encodeURIComponent(memoryId)}`,
      method: 'DELETE',
    }),
  /** The record's versions, newest (current) first. */
  memoryHistory: (id: string, memoryId: string): Promise<MemoryHistoryView> =>
    apiRequest({
      path: `${recordRoute(id)}/memory/${encodeURIComponent(memoryId)}/history`,
      schema: MemoryHistoryViewSchema,
    }),
  /** 409 `RECORD_VERSION_CONFLICT` when `body.expectedVersion` is no longer the current one. */
  revertMemory: (
    id: string,
    memoryId: string,
    body: RevertMemoryBody,
  ): Promise<MemoryHistoryView> =>
    apiRequest({
      path: `${recordRoute(id)}/memory/${encodeURIComponent(memoryId)}/revert`,
      method: 'POST',
      body,
      schema: MemoryHistoryViewSchema,
    }),
  /** What the deep agent's card shows of training; the library and the panel read the same routes. */
  trainingState: (id: string): Promise<TrainingState> =>
    apiRequest({
      path: `${recordRoute(id)}/training`,
      schema: TrainingStateSchema,
    }),
  startTraining: (id: string): Promise<TrainingStarted> =>
    apiRequest({
      path: `${recordRoute(id)}/training`,
      method: 'POST',
      schema: TrainingStartedSchema,
    }),
  training: (id: string, trainingId: string): Promise<TrainingView> =>
    apiRequest({
      path: `${recordRoute(id)}/training/${encodeURIComponent(trainingId)}`,
      schema: TrainingViewSchema,
    }),
  activateTraining: (
    id: string,
    trainingId: string,
  ): Promise<TrainingActivated> =>
    apiRequest({
      path: `${recordRoute(id)}/training/${encodeURIComponent(trainingId)}/activate`,
      method: 'POST',
      schema: TrainingActivatedSchema,
    }),
  startTestRun: (body: StartTestRunBody): Promise<TestRunStarted> =>
    apiRequest({
      path: '/api/test-runs',
      method: 'POST',
      body,
      schema: TestRunStartedSchema,
    }),
  testRun: (testRunId: string): Promise<TestRunView> =>
    apiRequest({ path: testRunRoute(testRunId), schema: TestRunViewSchema }),
  takeTestRun: (testRunId: string): Promise<TestRunTaken> =>
    apiRequest({
      path: `${testRunRoute(testRunId)}/take`,
      method: 'POST',
      schema: TestRunTakenSchema,
    }),
  activateTestRun: (
    testRunId: string,
    version: number,
  ): Promise<TrainingActivated> =>
    apiRequest({
      path: `${testRunRoute(testRunId)}/activate`,
      method: 'POST',
      body: { version } satisfies ActivateTestRunBody,
      schema: TrainingActivatedSchema,
    }),
  /** The servers usable to the employee and the model of a new record. */
  choices: (): Promise<LibraryChoices> =>
    apiRequest({ path: '/api/library/choices', schema: LibraryChoicesSchema }),
};

/** `/api/admin/library/…`: the panel's routes of the system records. */
const adminLibraryRoute = (segment: string): string =>
  `/api/admin/library/${encodeURIComponent(segment)}`;

/** The panel's agents and deep agents (design-library.md, admin routes). */
export const systemLibraryApi = {
  system: (): Promise<RecordSummary[]> =>
    apiRequest({
      path: adminLibraryRoute('system'),
      schema: RecordSummaryListSchema,
    }),
  get: (id: string): Promise<RecordDetail> =>
    apiRequest({ path: adminLibraryRoute(id), schema: RecordDetailSchema }),
  /** A system record without an owner (design-library.md KD-11); 409 `RECORD_NAME_TAKEN` `own` — a system record has the name. */
  create: (body: CreateRecordBody): Promise<RecordDetail> =>
    apiRequest({
      path: '/api/admin/library',
      method: 'POST',
      body,
      schema: RecordDetailSchema,
    }),
  /** A system record the administrator created; a built-in one answers 422 `builtin`. */
  remove: (id: string): Promise<void> =>
    apiRequest({ path: adminLibraryRoute(id), method: 'DELETE' }),
  save: (id: string, body: UpdateRecordBody): Promise<RecordDetail> =>
    apiRequest({
      path: adminLibraryRoute(id),
      method: 'PUT',
      body,
      schema: RecordDetailSchema,
    }),
  /** "Step limit for a new record". */
  settings: (): Promise<LibrarySettings> =>
    apiRequest({
      path: adminLibraryRoute('settings'),
      schema: LibrarySettingsSchema,
    }),
  saveSettings: (body: UpdateLibrarySettingsBody): Promise<LibrarySettings> =>
    apiRequest({
      path: adminLibraryRoute('settings'),
      method: 'PUT',
      body,
      schema: LibrarySettingsSchema,
    }),
};

/** The library's routes of the owner, or the panel's of the administrator on a system record. */
export const libraryClientOf = (mode: EditorMode) =>
  mode === 'system' ? systemLibraryApi : libraryApi;
