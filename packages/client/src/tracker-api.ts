import {
  TrackerNextRunResponseSchema,
  TrackerTaskListResponseSchema,
  TrackerTaskViewSchema,
  type TrackerNextRunResponse,
  type TrackerTaskListResponse,
  type TrackerTaskView,
  type TrackerWhen,
} from '@overture-os/contracts';

import { apiRequest } from './api-request';

/** The user's tasks: one function per route, its answer parsed by the contract schema. */

const TASKS_ROUTE = '/api/tracker/tasks';

const taskRoute = (id: string): string =>
  `${TASKS_ROUTE}/${encodeURIComponent(id)}`;

export const trackerApi = {
  /** The tasks in every state, recently changed first. */
  list: (): Promise<TrackerTaskListResponse> =>
    apiRequest({ path: TASKS_ROUTE, schema: TrackerTaskListResponseSchema }),
  get: (id: string): Promise<TrackerTaskView> =>
    apiRequest({ path: taskRoute(id), schema: TrackerTaskViewSchema }),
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
