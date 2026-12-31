import {
  TrackerNextRunResponseSchema,
  TrackerRunsPageSchema,
  TrackerTaskListResponseSchema,
  TrackerTaskViewSchema,
  type TrackerNextRunResponse,
  type TrackerRunsPage,
  type TrackerTaskCreateBody,
  type TrackerTaskListResponse,
  type TrackerTaskPatchBody,
  type TrackerTaskView,
  type TrackerWhen,
} from '@overture-os/contracts';

import { apiRequest } from './api-request';

/** The user's tasks: one function per route, its answer parsed by the contract schema. */

const TASKS_ROUTE = '/api/tracker/tasks';

const taskRoute = (id: string): string =>
  `${TASKS_ROUTE}/${encodeURIComponent(id)}`;

export const trackerApi = {
  /** The tasks in every state with `q` in the title or the instruction, recently changed first; an empty `q` is not sent. */
  list: (q: string): Promise<TrackerTaskListResponse> =>
    apiRequest({
      path:
        q === ''
          ? TASKS_ROUTE
          : `${TASKS_ROUTE}?${new URLSearchParams({ q }).toString()}`,
      schema: TrackerTaskListResponseSchema,
    }),
  get: (id: string): Promise<TrackerTaskView> =>
    apiRequest({ path: taskRoute(id), schema: TrackerTaskViewSchema }),
  create: (body: TrackerTaskCreateBody): Promise<TrackerTaskView> =>
    apiRequest({
      path: TASKS_ROUTE,
      method: 'POST',
      body,
      schema: TrackerTaskViewSchema,
    }),
  /** Changes only the fields of `patch`. */
  change: (id: string, patch: TrackerTaskPatchBody): Promise<TrackerTaskView> =>
    apiRequest({
      path: taskRoute(id),
      method: 'PATCH',
      body: patch,
      schema: TrackerTaskViewSchema,
    }),
  /** The task's runs, the latest first; the first page's `null` cursor is not sent. */
  runs: (id: string, cursor: string | null): Promise<TrackerRunsPage> =>
    apiRequest({
      path:
        cursor === null
          ? `${taskRoute(id)}/runs`
          : `${taskRoute(id)}/runs?${new URLSearchParams({ cursor }).toString()}`,
      schema: TrackerRunsPageSchema,
    }),
  remove: (id: string): Promise<void> =>
    apiRequest({ path: taskRoute(id), method: 'DELETE' }),
  /** The nearest run of a time; writes nothing. */
  nextRun: (when: TrackerWhen): Promise<TrackerNextRunResponse> =>
    apiRequest({
      path: `${TASKS_ROUTE}/next-run`,
      method: 'POST',
      body: when,
      schema: TrackerNextRunResponseSchema,
    }),
};
